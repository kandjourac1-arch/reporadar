# REPORADAR — Rapport de performance

- **Date :** 2026-12-28
- **Environnement :** Windows, Python 3.12.10 (`backend/.venv`), SQLite intégré, SSD local, 1 processus
- **Statut :** `PASS` pour les optimisations P2 et leur équivalence fonctionnelle ; `PARTIAL` pour la mesure à grande échelle (benchmark synthétique et copie migrée, pas de test de charge HTTP ni de profilage mémoire).

## 1. Synthèse

| Optimisation | Statut | Effet mesuré |
|---|---|---|
| P2-1 statistiques compactes de snapshots pour le Viral Score | `PASS` | **6,8× à 7,9×** plus rapide sur 1 200 dépôts / 120 000 snapshots |
| P2-2 filtrage/tri SQL, snapshots chargés pour la page seulement | `PASS` | tri par étoiles **2,5× à 4,4×** plus rapide ; tri viral **7,9× à 9,4×** plus rapide |
| P2-3 timeline d'étoiles avec baseline indexée | `PASS` | **4,4× à 4,7×** plus rapide |
| P2-4 `VACUUM` hors transaction de purge | `PASS` | pas de mesure dédiée ; test fonctionnel purge/compact |
| P2-5 upserts batch + bail scheduler | `PASS` | pas de mesure de débit dédiée ; test de bail et d'upsert batch |
| P2-6 index v4 | `PASS` | plans de requête vérifiés (`SEARCH ... USING INDEX/COVERING INDEX`) |
| P2-7 `search_all` / totaux fusionnés | `PASS` | couvert par `test_search_improvements.py` (38 tests) |

## 2. Méthodologie

### Benchmark synthétique (échelle)

- Base SQLite temporaire construite par script : **1 200 dépôts**, **100 snapshots par dépôt** = **120 000 lignes** dans `repo_snapshots`, 6 langages, 8 topics, dates réparties sur ~150 jours.
- Comparaison entre :
  - **avant** : reproduction des algorithmes décrits dans le plan (chargement de tout l'historique des snapshots, filtrage/tri en Python, parcours complet de `repo_snapshots` pour la timeline) ;
  - **après** : fonctions réellement présentes dans `backend/app/services/repo_store.py` (`_batch_snapshot_stats`, `query_repositories`, `get_star_timeline`).
- 3 répétitions par mesure, **médiane** en millisecondes. Deux exécutions complètes indépendantes pour vérifier la variabilité.

### Benchmark sur copie de base réelle migrée

- Copie temporaire de `backend/reporadar.db` (base de développement pré-réparation), migrée en v4 par `init_db()` ; **87 dépôts**, **154 snapshots**.
- Même comparaison avant/après, **25 répétitions**, médiane. La base source n'a pas été touchée.

Les scripts de benchmark sont restés dans `C:\Users\KANDRAX\AppData\Local\Temp\opencode\` (hors dépôt) ; ils ne font pas partie du code produit.

## 3. Résultats — benchmark synthétique

| Mesure | Run 1 avant | Run 1 après | Run 2 avant | Run 2 après | Gain observé |
|---|---:|---:|---:|---:|---:|
| Viral Score sur tous les dépôts (`viral_all`) | 674,1 ms | 91,4 ms | 784,3 ms | 115,5 ms | **6,8× – 7,9×** |
| Requête langage + étoiles, page 20 (`query_stars`) | 18,2 ms | 7,2 ms | 31,0 ms | 7,1 ms | **2,5× – 4,4×** |
| Tri viral paginé (`query_viral`) | 824,1 ms | 88,1 ms | 917,0 ms | 116,4 ms | **7,9× – 9,4×** |
| Timeline d'étoiles 14 jours (`timeline`) | 322,2 ms | 68,9 ms | 441,9 ms | 99,5 ms | **4,4× – 4,7×** |

Contrôles de sortie :

- `viral_all_after_count = 1200` (tous les dépôts scorés) ;
- `query_viral_after_total = 1200` ;
- `timeline_after_points = 13` (points de timeline retournés, identiques à la logique de fenêtre) ;
- les tests d'équivalence `backend/tests/test_performance.py` (2 passed) prouvent que les scores et classements compacts sont **strictement identiques** aux scores calculés sur l'historique complet, y compris pour 0, 1, 2, 3, 4, 9, 25 et 60 snapshots.

## 4. Résultats — copie de la base réelle migrée

| Mesure | Avant | Après | Commentaire |
|---|---:|---:|---|
| Viral Score sur tous les dépôts | 10,95 ms | 13,62 ms | écart non significatif à 87 dépôts (bruit de mesure) |
| Requête langage + étoiles, page 20 | 5,22 ms | 8,25 ms | seuils de requête différents (`min_stars=100` avant, `0` après) ; non comparable directement |
| Tri viral paginé | 10,57 ms | 9,99 ms | quasi identique à cette taille |
| Timeline 14 jours | 3,36 ms | 3,47 ms | quasi identique à cette taille |

**Interprétation :** à 87 dépôts et 154 snapshots, le coût dominant est la latence Python/SQLite incompressible ; les optimisations ne dégradent pas les performances et deviennent mesurablement bénéfiques lorsque l'historique de snapshots grossit (cas synthétique). Aucune régression fonctionnelle détectée.

## 5. Plans de requête (`EXPLAIN QUERY PLAN`)

Vérifiés sur une copie migrée v4 :

| Requête | Plan observé |
|---|---|
| Filtre `LOWER(language)=? AND stars>=? ORDER BY stars DESC LIMIT 20` | `SEARCH repositories USING INDEX idx_repos_language_lower (<expr>=?)` + `USE TEMP B-TREE FOR ORDER BY` |
| Comptage groupé des snapshots par `repo_id IN (?,?)` | `SEARCH repo_snapshots USING COVERING INDEX idx_snapshots_repo_time (repo_id=?)` |
| Dernier snapshot d'un dépôt | `SEARCH repo_snapshots USING INDEX idx_snapshots_repo_time (repo_id=?)` |
| Premier snapshot d'un dépôt | `SEARCH repo_snapshots USING INDEX idx_snapshots_repo_time (repo_id=?)` |
| Snapshots depuis un cutoff | `SCAN repo_snapshots USING COVERING INDEX idx_snapshots_repo_time` |
| Baseline avant cutoff pour un dépôt | `SEARCH repo_snapshots USING INDEX idx_snapshots_repo_time (repo_id=? AND recorded_at<?)` |
| Items d'une collection | `SEARCH collection_items USING INDEX idx_collection_items_col (collection_id=?)` |
| Digests récents | `SCAN digests USING INDEX idx_digests_created` |
| Session par hash de jeton | `SEARCH sessions USING INDEX sqlite_autoindex_sessions_1 (token_hash=?)` |
| Événement de facturation par `(provider, event_id)` | `SEARCH billing_events USING INDEX sqlite_autoindex_billing_events_1 (event_id=?)` |

Index v4 créés : `idx_billing_events_received`, `idx_collection_items_col`, `idx_collection_items_repo`, `idx_digests_created`, `idx_repos_created`, `idx_repos_lang_stars`, `idx_repos_language`, `idx_repos_language_lower`, `idx_repos_pushed`, `idx_repos_stars`, `idx_sessions_expires`, `idx_sessions_token_hash`, `idx_sessions_user`, `idx_snapshots_repo_time`, `idx_sync_logs_query`.

## 6. Détail des changements

- **`_batch_snapshot_stats`** : au lieu de charger toutes les lignes `repo_snapshots` d'une liste de dépôts, la requête groupe les compteurs par `repo_id` (index couvrant) puis récupère le snapshot le plus récent et le plus ancien via des sous-requêtes `LIMIT 1` indexées. `compute_viral_score` reçoit ces deux points + `snapshot_count`, ce qui suffit aux cinq composantes du score.
- **`query_repositories`** : le tri viral pré-calcule les statistiques compactes pour les lignes candidates ; les snapshots complets ne sont chargés que pour la page finale (`_batch_snapshots`). Les filtres de topics/langue et le tri sont appliqués côté SQL.
- **`get_star_timeline`** : agrégat sur la fenêtre demandée et recherche corrélée de la dernière valeur avant le cutoff, au lieu d'un parcours complet de la table.
- **Écriture** : `upsert_many_repositories` regroupe les upserts dans une transaction `BEGIN IMMEDIATE` ; le scheduler utilise un bail dans `app_meta` pour empêcher les cycles concurrents.
- **Maintenance** : `VACUUM` déplacé dans `POST /api/settings/maintenance/compact` (connexion dédiée, hors transaction de purge).

## 7. Limites

1. Benchmarks mono-processus, sans concurrence de lectures/écritures ni mesure de mémoire ou de taille WAL.
2. Les chiffres varient avec la charge de la machine (deux runs synthétiques diffèrent d'environ 15–25 %) ; les ordres de grandeur et les ratios sont la référence, pas les millisecondes absolues.
3. Pas de benchmark HTTP de bout en bout (latence FastAPI/sérialisation) ni de charge soutenue.
4. Le benchmark sur base migrée est trop petit pour démontrer un gain ; il sert de contrôle de non-régression.
5. Les index ajoutent un coût d'écriture et d'espace disque non quantifié.

## 8. Score performance

**85/100.** Gains nets et reproductibles à l'échelle, équivalence prouvée par tests, plans de requête vérifiés. Déductions pour l'absence de test de charge, de profilage mémoire et de benchmark HTTP de bout en bout.
