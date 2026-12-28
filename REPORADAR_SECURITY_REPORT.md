# REPORADAR — Rapport de sécurité

- **Date :** 2026-12-28
- **Version auditée :** `0.1.2` + correctifs locaux non commités
- **Périmètre :** backend FastAPI, frontend React/TypeScript, SQLite, scripts d'exploitation, configuration Docker/nginx, facturation webhooks
- **Référence :** `REPORADAR_REPAIR_PLAN.md` (P0/P1). `REP0RADAR_AUDIT.md` était absent du workspace ; les constats de départ sont ceux reconstruits dans le plan.
- **Verdict :** `PASS` pour les contrôles locaux automatisés ; `PARTIAL` pour le durcissement d'exploitation (configuration Docker validée statiquement, moteur Docker non disponible) ; `BLOCKED BY EXTERNAL REQUIREMENT` pour la validation réelle Stripe / Lemon Squeezy.

## 1. Synthèse

Les bloqueurs P0 identifiés dans le plan ont été traités dans le code et couverts par des tests automatisés. Les 83 tests backend passent, dont 8 tests de sécurité dédiés, 5 tests d'authentification/scheduler, 5 tests de facturation et 2 tests OpenAPI. Le frontend compile (`tsc --noEmit`), passe ses 10 tests Vitest et construit son bundle de production.

Aucun secret n'a été affiché dans les sorties de test ou les rapports. Aucune action destructive n'a été exécutée sur la base `backend/reporadar.db` : les essais de migration et de benchmark ont utilisé des copies temporaires.

## 2. Bloqueurs P0 — statut et preuves

| ID | Statut | Correctif appliqué | Preuve |
|---|---|---|---|
| P0-1 Auth désactivée par défaut | `PASS` | `auth_required=True` par défaut ; `POST /api/auth/setup` unique pour créer le propriétaire ; aucune route publique d'inscription ; `AUTH_REQUIRED=false` reste un contournement local explicite et documenté. | `test_auth_required_blocks_all_protected_endpoints` (401 sur les routes protégées), `test_owner_setup_cookie_session_csrf_and_logout`, OpenAPI sans `/api/auth/register`. |
| P0-2 Secret/JWT faible ou éphémère | `PASS` | Jetons opaques `srs_…` ; seule l'empreinte HMAC-SHA256 est stockée en base ; pepper persistant généré dans `app_meta` si `AUTH_SECRET` est vide ; valeur explicite faible/courte rejetée au démarrage ; sessions expirables et révocables. | `test_auth_secret_validation_and_cookie_security_flags`, `test_bearer_token_validation_and_tampering`. |
| P0-3 Exposition réseau Docker / proxies | `PASS` (statique) / `NON EXÉCUTÉ` (runtime) | nginx publié sur `127.0.0.1:8080` uniquement ; backend non publié ; `AUTH_REQUIRED=${AUTH_REQUIRED:-true}` ; `ENABLE_DOCS=false` par défaut en Compose ; réseau dédié `172.28.0.0/24` ; `TRUSTED_PROXIES` limité à ce sous-réseau et loopback ; conteneurs non-root, rootfs `read_only`, `tmpfs`, `cap_drop: ALL`, `no-new-privileges`. | Revue de `docker-compose.yml` + parsing YAML programmatique (`read_only=True` pour backend/frontend, `backend_ports=None`, port `127.0.0.1:8080:8080`). `test_security_helpers_headers_sanitization_and_proxy_ip`. **Docker CLI absent** : `docker compose config` et build non lancés. |
| P0-4 Export HTTP de la base brute | `PASS` | `/api/settings/backup` supprimé ; `GET /api/settings/export` (admin) retourne un JSON portable sans `users`, `sessions`, `app_meta`, licence ni événements de facturation ; sauvegarde/restauration complètes via `scripts/backup_db.py` (backup online + `quick_check`, permissions restrictives) et `scripts/restore_db.py --confirm` (sauvegarde de sécurité préalable). | `test_settings_export_never_includes_credentials_sessions_or_secrets`, `test_backup_and_restore_scripts_verify_and_confirm`, OpenAPI sans `/api/settings/backup`. |
| P0-5 Webhooks non idempotents / désordonnés | `PASS` (mocké) | Vérification HMAC, tolérance temporelle Stripe, corps borné, ledger transactionnel `processing → processed/failed`, reprise des événements échoués, doublons idempotents, événements plus anciens ignorés via `last_event_at`, remboursement complet révoquant la licence, mapping prix/variant vérifié sans repli métadonnées non sûr. | `test_stripe_webhook_verification_idempotency_ordering_and_refund`, `test_lemon_squeezy_webhooks_ordering_expiry_and_checkout`. Validation fournisseur réelle : `BLOCKED BY EXTERNAL REQUIREMENT`. |
| P0-6 Endpoint de simulation de plan | `PASS` | `/api/billing/plan/simulate` supprimé du backend et de l'UI. | OpenAPI (`test_openapi_schema_and_core_routes`) + revue frontend. |
| P0-7 Purge / maintenance destructives | `PASS` | Purge admin-only avec `confirm=true` ; `VACUUM` retiré du flux de purge et déplacé dans `POST /api/settings/maintenance/compact` (admin, connexion dédiée hors transaction). | `test_snapshot_retention_purge_preserves_latest`, `test_full_api_and_storage_flow`, OpenAPI. |
| P0-8 Usurpation d'IP / limitation de débit | `PASS` | `X-Real-IP`/`X-Forwarded-For` acceptés uniquement depuis `TRUSTED_PROXIES` ; limiteurs à fenêtre glissante sur setup/login, sync forcée, recherche/découverte/résolution/recherche unifiée, veille, idées, digests ; stockage borné. | `test_security_helpers_headers_sanitization_and_proxy_ip` et tests d'auth. Pas de test de charge HTTP. |
| P0-9 Jeton exposé au JS / CSRF | `PASS` | Cookie `reporadar_session` HttpOnly, SameSite=Strict, Secure sur HTTPS ; cookie CSRF lisible + en-tête `X-CSRF-Token` + contrôle `Origin` pour les mutations par cookie ; plus de jeton en `localStorage` ; bearer conservé pour les scripts locaux ; gestion globale du 401 côté SPA. | `test_owner_setup_cookie_session_csrf_and_logout`, `test_bearer_token_validation_and_tampering`, `tsc`, Vitest, build Vite. |
| P0-10 Injection dans les exports / URL | `PASS` | Échappement Markdown des champs non fiables (titres, dépôts, notes, tendances, avertissements), URLs limitées à `http:`/`https:` sans identifiants ni caractères de contrôle, HTML de digest échappé, CSV neutralisant les préfixes de formule, `LIKE` échappé. | `test_digest_generation_escaping_and_exports`, `test_security_helpers_headers_sanitization_and_proxy_ip`. |

## 3. Authentification, sessions et contrôle d'accès

- **Compte unique :** un seul propriétaire local, créé une seule fois (`POST /api/auth/setup`, 409 si déjà configuré). Pas d'inscription publique ni de gestion multi-tenant.
- **Mots de passe :** hachage `scrypt`, longueur minimale imposée à la création (≥ 10 caractères).
- **Sessions :** jeton opaque `srs_…` retourné au client ; hash HMAC-SHA256 stocké dans `sessions` ; TTL borné (1–720 h, défaut 72 h) ; logout, logout-all et changement de mot de passe révoquant les autres sessions.
- **Anti-bruteforce :** verrouillage persisté en base (`failed_login_attempts`, `locked_until`) après `MAX_FAILED_LOGINS` (défaut 5) pendant `LOGIN_LOCKOUT_MINUTES` (défaut 15), plus limiteur IP sur login/setup.
- **Rôles :** les actions d'administration (export JSON, compact, purge, diagnostic Ollama, journal de facturation) sont réservées au rôle `admin` ; test RBAC dédié.
- **Cookies :** `HttpOnly`, `SameSite=Strict`, `Secure` automatique en HTTPS ou forcé par `COOKIE_SECURE`.

## 4. Protection des données et exploitation

- **Secrets :** uniquement en variables d'environnement / `backend/.env` (non suivi par git). `SettingsStatus` et OpenAPI n'exposent ni `GITHUB_TOKEN`, ni `AUTH_SECRET`, ni `STRIPE_WEBHOOK_SECRET`, ni `STRIPE_SECRET_KEY`, ni `LEMON_SQUEEZY_WEBHOOK_SECRET`, ni `DATABASE_URL`.
- **Sauvegardes :** `python scripts/backup_db.py` (wrapper racine vers `backend/scripts/backup_db.py`) crée une copie cohérente par API SQLite, vérifie `PRAGMA quick_check`, applique des permissions restrictives ; `restore_db.py` exige `--confirm`, vérifie l'intégrité et crée une sauvegarde de sécurité avant remplacement. Testés sur bases temporaires.
- **Export de données :** JSON uniquement, sans tables d'authentification, de session, de licence ou d'événements de facturation.
- **Base de données :** WAL, `busy_timeout=5000`, `synchronous=NORMAL`, `foreign_keys=ON`, contrôle d'intégrité après migrations, sauvegarde `.pre-v2-*.bak` avant migration legacy.
- **Réseau :** nginx transmet l'IP réelle via `X-Real-IP` ; uvicorn ne fait pas confiance aux en-têtes proxy par lui-même ; nginx ajoute CSP, COOP/CORP, masque le serveur et limite le corps des requêtes à 1 Mo.
- **Analyse externe :** lecture seule des métadonnées/README/manifests via API ; aucun clonage ni exécution de code tiers.

## 5. Limites et risques résiduels

1. **Stripe / Lemon Squeezy en conditions réelles non testés** (`BLOCKED BY EXTERNAL REQUIREMENT`) : signatures et API couvertes par mocks uniquement ; aucun paiement réel effectué.
2. **Runtime Docker non exécuté** : Docker n'est pas installé dans l'environnement de réparation. La configuration a été relue et parsée, pas lancée.
3. **Limiteurs en mémoire** : réinitialisés au redémarrage du processus ; ils ne remplacent pas un reverse proxy de production pour une exposition publique (hors cible locale).
4. **SQLite non chiffré au repos** : protection assurée par les permissions du système de fichiers local ; à documenter si le poste est partagé.
5. **Pas de test d'intrusion externe ni de test E2E navigateur complet** : couverture par tests unitaires/intégration, `tsc`, Vitest et build.
6. **`AUTH_REQUIRED=false`** reste possible pour un poste isolé ; c'est un contournement assumé et documenté.
7. **Sessions / audit** : pas de rotation automatique du jeton CSRF en cours de session ni de journal d'audit applicatif complet (hors périmètre du plan).

## 6. Score sécurité

**90/100** sur la base des preuves locales ci-dessus. Le score est plafonné par l'absence de validation réelle des prestataires de paiement et de runtime Docker, et par les limites intranet/poste local (limiteurs en mémoire, base non chiffrée).
