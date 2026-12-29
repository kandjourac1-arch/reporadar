# REPORADAR — Rapport d'architecture

- **Date :** 2026-12-28
- **Version :** `0.1.2` + refactoring local single-user (non commité)
- **Statut global :** `PASS` pour l'architecture locale mono-utilisateur, la migration de schéma et la séparation des services ; `PARTIAL` pour le déploiement conteneurisé (configuration validée statiquement, runtime Docker non exécuté).

## 1. Décision d'architecture

REPORADAR est passé d'une ébauche SaaS multi-tenant à un **monolithe local-first mono-utilisateur** :

- un seul propriétaire local, une seule base SQLite, aucun concept de workspace/tenant dans les tables, requêtes, schémas API ou écrans ;
- FastAPI + SQLite (WAL) côté serveur, React 18 + TypeScript + Vite + Tailwind côté client ;
- aucune dépendance cloud obligatoire : GitHub public, Ollama et facturation sont optionnels ;
- Stripe et Lemon Squeezy restent pris en charge via une licence locale unique (`free` / `pro`).

## 2. Vue d'ensemble

```mermaid
flowchart LR
    UI["SPA React/TS (Vite :5173 ou nginx :8080)"] -->|"/api/* + cookie de session + CSRF"| API["FastAPI (:8000)"]
    API --> R["Routers: auth, dashboard, trending, repositories, intelligence, trends, ideas, collections, digests, billing, settings"]
    R --> S["Services: auth, security, billing, repo_store, github_client, discovery, viral_score, intelligence, trend_detector, idea_generator, digest_generator, scheduler"]
    S --> DB[("SQLite WAL : reporadar.db")]
    S -.->|"HTTPS lecture seule, cache TTL"| GH["GitHub REST API"]
    S -.->|"HTTP local optionnel"| OL["Ollama :11434"]
    S -.->|"Webhooks signés + API checkout/portal"| PAY["Stripe / Lemon Squeezy"]
```

### Backend

- **Point d'entrée :** `backend/app/main.py` (lifespan : validation de la config d'auth, `init_db`, scheduler optionnel, CORS, headers de sécurité).
- **Configuration :** `backend/app/config.py` (`pydantic-settings`), valeurs par défaut sûres : `AUTH_REQUIRED=true`, `ENFORCE_PLANS=false`, docs activées en local, bornes sur TTL, verrouillage, taille des webhooks.
- **Routers :** `auth`, `billing`, `collections`, `dashboard`, `digests`, `ideas`, `intelligence`, `repositories`, `settings`, `trending`, `trends`.
- **Services :** auth/session/CSRF, sécurité (IP, headers, sanitization, limiteurs), billing, accès données `repo_store`, clients externes, calcul de score viral, génération de digests, scheduler avec bail inter-processus.
- **Scripts locaux :** `backend/scripts/backup_db.py`, `restore_db.py` ; wrappers à la racine dans `scripts/`.

### Frontend

- `frontend/src/api/client.ts` : client unique `fetch` avec `credentials: "include"`, en-tête `X-CSRF-Token` sur les mutations `/api/`, aucune lecture/écriture de jeton en `localStorage`.
- Pages migrées : `AccountPage` (setup premier lancement, login, logout, changement de mot de passe), `BillingPage` (plans Free/Pro, checkout/portal réels, historique), `SettingsPage` (export JSON, compact, purge confirmée), `DashboardPage`, `DigestPage` (libellés locaux, plus de mention Team).
- `frontend/src/types.ts` aligné sur les schémas backend : plus de `workspace_id`, `simulation_allowed` ni `team` ; ajout de `setup_required`, `authenticated`, `effective_plan`, `checkout_configured`.
- Build : chunks de route chargés à la demande ; `tsc --noEmit` et `vite build` réussissent.

## 3. Modèle de données SQLite

Chaque connexion applique WAL, `busy_timeout=5000`, `synchronous=NORMAL`, `foreign_keys=ON`. Les migrations sont versionnées dans `schema_migrations` et exécutées dans une transaction avec sauvegarde préalable.

| Table | Rôle | Points clés |
|---|---|---|
| `repositories` | Dernières métadonnées normalisées par dépôt | index langue, étoiles, dates de création/push |
| `repo_snapshots` | Série temporelle `(stars, forks, open_issues, watchers)` | index `(repo_id, recorded_at DESC, id DESC)`, déduplication 60 s |
| `repo_analyses` | Rapports d'intelligence en cache JSON | consultables hors ligne |
| `collections` / `collection_items` | Collections sauvegardées, notes, vues comparatives | nom unique globalement (plus de workspace) |
| `sync_logs` | Journal des synchronisations et erreurs | index de requête |
| `digests` | Digests hebdomadaires sauvegardés | plus de workspace |
| `discovery_cache` | Cache TTL résolution/découverte | |
| `users` | Compte propriétaire local | `email` unique, `password_hash` scrypt, rôle, colonnes de verrouillage |
| `sessions` | Sessions opaques | hash HMAC-SHA256 uniquement, expiration, révocation |
| `app_meta` | Métadonnées persistantes | pepper d'auth généré, bail du scheduler |
| `license_state` | Licence locale unique | `plan`, `status`, identifiants prestataire, périodes, `last_event_at` |
| `billing_events` | Ledger des webhooks | unique `(provider, event_id)`, états `processing/processed/failed/ignored`, tentatives, dernière erreur |

### Migrations

- **v1 :** schéma de base.
- **v2 :** consolidation des tables multi-workspace legacy (`collections`, `digests`, `users`, `workspace_billing`) vers le modèle mono-utilisateur ; déduplication des noms de collections, conservation des lignes, sélection de la meilleure licence héritée ; sauvegarde `*.pre-v2-*.bak` avant migration.
- **v3 :** sessions, `app_meta`, colonnes de verrouillage, ledger de facturation.
- **v4 :** index des chemins de requête fréquents.
- **Contrôles :** `PRAGMA quick_check` et `PRAGMA foreign_key_check` après migration ; rollback atomique en cas d'échec.

**Vérification réelle :** une copie temporaire de `backend/reporadar.db` (87 dépôts, 154 snapshots, 7 analyses, 3 digests, 1 utilisateur, ancienne table `workspace_billing`) a été migrée avec succès : tables `sessions`/`license_state` créées, licence `('pro', 'active')`, `collections` sans `workspace_id`, sauvegarde `legacy.db.pre-v2-*.bak` générée. La base source n'a pas été modifiée.

## 4. Flux d'authentification et de requête

1. Premier lancement : `GET /api/auth/status` indique `setup_required=true`.
2. `POST /api/auth/setup` crée le propriétaire unique, ouvre une session et pose les cookies `reporadar_session` et `reporadar_csrf`.
3. Login : `POST /api/auth/login` vérifie le mot de passe (scrypt), applique le verrouillage et le limiteur IP, ouvre une session.
4. Requêtes API : cookie de session ou bearer `srs_…` (scripts locaux).
5. Mutations par cookie : `X-CSRF-Token` doit correspondre au cookie CSRF et l'`Origin`/`Referer` doit être autorisé.
6. Logout / changement de mot de passe : révocation en base ; le changement de mot de passe révoque les autres sessions.

## 5. Domaine facturation

- Plans : `free` et `pro` uniquement ; fonctionnalités et limites déclarées correspondent au code appliqué.
- `ENFORCE_PLANS=false` (défaut local) débloque tout ; `ENFORCE_PLANS=true` applique la licence locale.
- La licence ne change que via webhooks signés et vérifiés (Stripe ou Lemon Squeezy), jamais par un endpoint de simulation.
- Traitement transactionnel : réservation de l'événement (`processing`), application de l'état + passage `processed`, commit ; échec → `failed` + HTTP 500 pour permettre le retry fournisseur.
- Checkout/portail : API Stripe côté serveur, lien hébergé Lemon Squeezy ou liens statiques configurés ; `503` si non configuré ; réponses fournisseur invalides rejetées.

## 6. Performance et intégrité

- Statistiques compactes de snapshots (`_batch_snapshot_stats`) : dernier + premier snapshot et compteur, au lieu de charger tout l'historique.
- Filtres et tri SQL pour les dépôts ; snapshots chargés uniquement pour la page courante (ou stats compactes pour le tri viral).
- Timeline d'étoiles : requête sur la fenêtre + baseline indexée par recherche corrélée.
- Upserts de synchronisation en transaction unique (`upsert_many_repositories`).
- Scheduler : bail dans `app_meta` empêchant deux processus de lancer le même cycle.
- `VACUUM` uniquement via action admin explicite.
- Mesures et limites détaillées dans `REPORADAR_PERFORMANCE_REPORT.md`.

## 7. Déploiement local et Docker

- **Mode développement :** Vite `:5173` + uvicorn `:8000` via `start-backend.bat` / README.
- **Mode conteneurisé :** `docker-compose.yml` avec deux services :
  - `backend` : non publié sur l'hôte, rootfs en lecture seule, `tmpfs /tmp`, `cap_drop: ALL`, `no-new-privileges`, volume `reporadar_data:/data`, healthcheck `/api/health`, réseau interne `172.28.0.0/24`.
  - `frontend` : nginx non-root, publié sur `127.0.0.1:8080:8080`, rootfs en lecture seule, tmpfs nginx, `cap_drop: ALL`, `no-new-privileges`, dépend du backend sain.
- **nginx :** proxy `/api/*` et `/healthz`, en-têtes CSP/COOP/CORP/X-Content-Type-Options/Referrer-Policy, `client_max_body_size 1m`, `server_tokens off`.
- **Configuration :** `.env.example` (racine, Docker) et `backend/.env.example` (local), sans secret réel.

**Statut :** configuration relue et parsée via PyYAML (`services: [backend, frontend]`, port loopback, backend sans port, `read_only=True`) ; **Docker n'est pas installé** dans l'environnement, donc `docker compose config`, build et démarrage n'ont pas été exécutés.

## 8. Tests et validation de l'architecture

| Vérification | Résultat |
|---|---|
| Suite backend `pytest backend/tests` | **83 passed**, 1 warning, ~16 s (dernier run complet) |
| Tests dédiés modèle mono-utilisateur / migration legacy | `test_single_user_data_model_has_global_uniqueness_without_workspace_columns`, `test_legacy_saas_db_migrates_to_single_user_license_state` |
| OpenAPI (routes requises/retirées, schémas sans secrets ni workspace) | 2 passed |
| Scheduler lease + upserts batch | `test_scheduler_lease_prevents_concurrent_auto_sync_and_batches_upserts` |
| Frontend `tsc --noEmit` | exit 0 |
| Frontend Vitest | 10 passed |
| Frontend build Vite | réussi |
| `pip check` | aucune dépendance cassée |
| `compileall` backend/tests/scripts | exit 0 |
| Parsing YAML Compose | OK (runtime non exécuté) |

## 9. Décisions notables et compromis

1. **Suppression plutôt que maintien de compatibilité multi-tenant :** les anciennes bases sont migrées, mais l'API et l'UI n'exposent plus de workspace. Les tests SaaS obsolètes ont été réécrits.
2. **Sessions opaques plutôt que JWT :** révocation immédiate et stockage de hash uniquement, au prix d'une lecture SQLite par requête authentifiée (acceptable en local).
3. **Licence locale non vérifiée en ligne :** adaptée à un usage hors ligne ; un utilisateur avec accès physique à la base peut modifier son état, ce qui est cohérent avec une application locale mono-utilisateur.
4. **Tests Windows :** `backend/tests/conftest.py` partage un portail anyio et fiabilise `socketpair` (code de test uniquement) pour éviter l'épuisement des ports éphémères ; le code produit n'est pas modifié par ce contournement.
5. **Pas de framework de migration externe :** migrations SQLite maison, versionnées et testées, suffisantes pour le périmètre.

## 10. Limites et dette restante

- Validation réelle Stripe / Lemon Squeezy impossible sans comptes de test (`BLOCKED BY EXTERNAL REQUIREMENT`).
- Runtime Docker / nginx conteneurisé non exécuté.
- Pas de tests de composants React avec `@testing-library/react` (déjà listé comme amélioration future).
- Pas de chiffrement de la base au repos ni de audit log applicatif complet.
- `REP0RADAR_AUDIT.md` d'origine absent : traçabilité limitée au plan de réparation reconstruit.

## 11. Score architecture

**89/100.** Architecture mono-utilisateur cohérente, migrations sûres et vérifiées, séparation claire routers/services, configuration assainie. Déductions pour l'absence de validation runtime Docker et de validation réelle des intégrations de paiement, ainsi que pour la dette de tests frontend.
