# REPORADAR — Rapport facturation & licences

- **Date :** 2026-12-28
- **Périmètre :** licence locale Free/Pro, Stripe, Lemon Squeezy, checkout/portail, webhooks, UI Plans & License
- **Statut :** `PASS` (tests locaux avec charges utiles signées et API mockées) ; `BLOCKED BY EXTERNAL REQUIREMENT` (validation en direct Stripe / Lemon Squeezy, aucun compte ni secret réel disponible).
- **Important :** aucun paiement réel, remboursement réel, création de produit ou modification de compte fournisseur n'a été effectué.

## 1. Modèle économique retenu

Le modèle SaaS multi-tenant (plans `team`, workspaces, quota d'équipe, simulation de plan) a été remplacé par une **licence locale unique** stockée dans SQLite (`license_state`, une seule ligne) :

- plans : `free` et `pro` uniquement ;
- statuts : `free`, `trial`, `active`, `past_due`, `canceled`, `expired`, `refunded` ;
- statuts donnant droit à Pro : `active`, `trial` ; expiration normalisée paresseusement lorsque `current_period_end` est dépassé ;
- `ENFORCE_PLANS=false` par défaut en local : toutes les fonctionnalités restent débloquées ;
- `ENFORCE_PLANS=true` : les limites et options Pro sont réellement appliquées ;
- aucun endpoint de simulation : la licence ne change que via webhook signé/vérifié.

### Offre déclarée dans le code

| Plan | Prix indicatif | Limites / options |
|---|---|---|
| **Free** | 0 € | 3 collections, 3 digests sauvegardés, 5 dépôts max par digest, 20 dépôts max par sync ; exports Markdown/X/TXT des digests et Markdown/JSON des collections ; pas de HTML newsletter, LinkedIn, CSV, marque blanche ni enrichissement Ollama. |
| **Pro** | 15 €/mois (hypothèse à valider) | 50 collections, 100 digests sauvegardés, 20 dépôts max par digest, 50 dépôts max par sync ; HTML newsletter, post LinkedIn, export CSV, enrichissement Ollama optionnel, branding/sponsor. |

Les fonctionnalités non implémentées (`api_access`, `team_workspaces`, `scheduled_reports`) ne sont plus annoncées. Le plan `team` a été retiré du backend, des tests, des exemples de configuration et de l'UI.

## 2. État de licence et audit

- `billing_events` : ledger unique par `(provider, event_id)` avec type d'événement, statut (`processing`, `processed`, `failed`, `ignored`), résumé, date fournisseur, hash de charge utile, nombre de tentatives, dernière erreur, dates de réception/traitement.
- `_process_event` : réclamation atomique de l'événement (`processing`), application de l'état et passage `processed` dans la même transaction ; en cas d'échec, l'événement est marqué `failed` et le webhook répond 500 pour déclencher le retry fournisseur ; un événement `failed` ou `processing` resté bloqué peut être repris.
- **Idempotence :** un doublon déjà traité n'applique rien et est signalé comme `duplicate`.
- **Ordre :** `license_state.last_event_at` / `last_event_id` permettent d'ignorer un événement strictement plus ancien que le dernier état appliqué.
- **Bornes :** corps limité par `WEBHOOK_MAX_BODY_BYTES` (défaut 1 048 576 octets), `Content-Length` validé, JSON mal formé ou structure invalide → 400.
- **Secrets manquants :** webhook fail-closed (`503`), aucune utilisation de secret par défaut.

## 3. Stripe

### Vérification

- En-tête `Stripe-Signature` : schéma `t=…,v1=…`, HMAC-SHA256 sur `"{timestamp}.{payload}"` avec `STRIPE_WEBHOOK_SECRET`, tolérance de 300 secondes contre le rejeu, comparaison à temps constant.
- Endpoint : `POST /api/billing/webhooks/stripe`.

### Événements traités

| Événement Stripe | Comportement |
|---|---|
| `checkout.session.completed` | Traité uniquement si `payment_status` vaut `paid` ou `no_payment_required` ; le prix doit correspondre à `STRIPE_PRICE_PRO` (via `STRIPE_PRICE_PRO` / lignes d'abonnement). Sans prix vérifiable, l'événement est ignoré en attendant l'événement d'abonnement ; un prix non mappé n'active rien. |
| `customer.subscription.created` / `customer.subscription.updated` | Mappe statut (`active`/`trialing` → `active`/`trial`, `past_due`/`unpaid`/`incomplete` → `past_due`, `canceled`/`paused` → `canceled`, `incomplete_expired` → `expired`), prix, identifiants client/abonnement, périodes et `cancel_at_period_end`. |
| `customer.subscription.deleted` | Statut `canceled`, plan effectif Free. |
| `invoice.paid` / `invoice.payment_succeeded` | Renouvelle/réactive l'abonnement (`active`), récupère les identifiants et périodes si présents. |
| `invoice.payment_failed` | Statut `past_due`. |
| `charge.refunded` | Remboursement **complet** uniquement (`refunded=true` ou `amount_refunded >= amount`) → statut `refunded`, plan `free` ; un remboursement partiel est ignoré. |
| Autres événements | Journalisés en no-op, sans changement d'état. |

### Checkout et portail

- `POST /api/billing/checkout` : plan `pro` uniquement (422 sinon) ; si `STRIPE_SECRET_KEY`, `STRIPE_PRICE_PRO` et une clé API sont configurés, création d'une session Stripe Checkout côté serveur (`success_url`/`cancel_url` basées sur `PUBLIC_APP_URL`) ; toute réponse fournisseur invalide ou URL non sûre → 502/503, jamais de redirection arbitraire.
- `POST /api/billing/portal` : session du portail de facturation Stripe créée côté serveur si la clé API est configurée et qu'un client existe ; sinon lien statique `BILLING_PORTAL_URL` s'il est configuré et sûr (`http`/`https`) ; sinon `503`.
- Aucune configuration `stripe_portal_configuration_id` n'est requise (setting retiré des exemples).

## 4. Lemon Squeezy

- Endpoint : `POST /api/billing/webhooks/lemon-squeezy`.
- Signature : en-tête `X-Signature`, HMAC-SHA256 hexadécimal du corps brut avec `LEMON_SQUEEZY_WEBHOOK_SECRET`, comparaison à temps constant.
- Mapping du plan : le `variant_id` est vérifié en priorité contre `LEMON_SQUEEZY_VARIANT_PRO` (tout autre variant est refusé) ; la métadonnée `plan` n'est utilisée comme repli que si `LEMON_SQUEEZY_VARIANT_PRO` n'est pas configuré et qu'elle vaut un plan valide (`free`/`pro`).

| Événement Lemon Squeezy | Comportement |
|---|---|
| `subscription_created` / `subscription_updated` | Applique statut, plan, identifiants, périodes, `trial_ends_at`, drapeau annulation ; une annulation programmée (`cancelled=true` avec fin de période future) reste `active` avec `cancel_at_period_end=true`. |
| `subscription_cancelled` | Si `ends_at` est dans le futur : maintient `active` jusqu'à la fin de période (`cancel_at_period_end=true`) ; sinon `canceled`. |
| `subscription_expired` | Statut `expired`. |
| `subscription_paused` | Statut `canceled`. |
| `subscription_unpaused`, `subscription_resumed`, `subscription_payment_success`, `subscription_payment_recovered` | Réactive (`active`), `cancel_at_period_end=false`. |
| `subscription_payment_failed` | Statut `past_due`. |
| `order_created` / `order_paid` | Active Pro pour un achat valide. |
| `order_refunded` | Statut `refunded`, plan `free`. |
| Autres événements | Journalisés en no-op. |

- **Checkout :** si `LEMON_SQUEEZY_STORE_SLUG` et `LEMON_SQUEEZY_VARIANT_PRO` sont configurés (format validé par regex), génère l'URL hébergée `https://{slug}.lemonsqueezy.com/checkout/buy/{variant}` avec l'email pré-rempli ; sinon lien statique `CHECKOUT_URL_PRO` ; sinon `503`.
- **Portail :** pas d'API portail dédiée Lemon Squeezy dans le code ; seul `BILLING_PORTAL_URL` statique est utilisé s'il est configuré.

## 5. Configuration

Variables backend (toutes optionnelles, jamais exposées par l'API) :

- `BILLING_PROVIDER` : `none` | `stripe` | `lemon_squeezy`
- `ENFORCE_PLANS` : `false` par défaut
- `STRIPE_WEBHOOK_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_PRICE_PRO`
- `LEMON_SQUEEZY_WEBHOOK_SECRET`, `LEMON_SQUEEZY_VARIANT_PRO`, `LEMON_SQUEEZY_STORE_SLUG`
- `CHECKOUT_URL_PRO`, `BILLING_PORTAL_URL`
- `PUBLIC_APP_URL`, `WEBHOOK_MAX_BODY_BYTES`

`backend/.env` local a été nettoyé des variables `team` et `DATABASE_URL`, avec `AUTH_REQUIRED=true` et `BILLING_PROVIDER=none`. `.env.example` et `backend/.env.example` documentent les variables valides.

## 6. Preuves d'exécution

Dernier run complet : **83 passed, 1 warning** (`pytest backend/tests`, ~16 s). Tests de facturation dédiés (`backend/tests/test_monetization.py`, 5 passed) :

1. `test_digest_generation_escaping_and_exports` — échappement des champs, exports HTML/Markdown/CSV et neutralisation des formules.
2. `test_plan_enforcement_and_webhook_driven_upgrade` — limites Free/Pro, upgrade par webhook signé, features débloquées.
3. `test_stripe_webhook_verification_idempotency_ordering_and_refund` — signature invalide/expirée, doublon, retry après échec, événement hors séquence, remboursement complet et partiel, prix inconnu.
4. `test_stripe_checkout_and_portal_with_mocked_provider_api` — création de session checkout/portail via API Stripe mockée, cas non configuré/réponse invalide.
5. `test_lemon_squeezy_webhooks_ordering_expiry_and_checkout` — signature, ordre, annulation en fin de période, expiration, remboursement, checkout hébergé.

Autres tests liés :

- `test_openapi.py` : routes billing/webhooks présentes, `/api/billing/plan/simulate` absente, aucun schéma n'expose de secret.
- `test_security.py` : export/backup sans secrets ; RBAC sur le journal de facturation ; migration d'une licence legacy `team`/`pro` vers `license_state` (`pro` actif).

## 7. Limites, risques et éléments bloqués

1. **Validation fournisseur réelle : `BLOCKED BY EXTERNAL REQUIREMENT`.** Aucun compte Stripe/Lemon Squeezy de test, aucune réception de webhook réel, aucun remboursement/renouvellement réel. Les tests couvrent la logique avec des payloads signés et des clients HTTP mockés, pas l'exactitude des payloads réels de bout en bout.
2. **Pas de test de charge webhook** ni de simulation de pannes réseau prolongées.
3. **Licence locale non vérifiée en ligne :** copiable/modifiable par un utilisateur ayant accès à la base ; cohérent avec une application locale mono-utilisateur, à garder en tête si un service hébergé était proposé.
4. **Portail Lemon Squeezy :** uniquement via URL statique, pas via API.
5. **Validation commerciale non faite :** les prix (15 €/mois) restent des hypothèses.
6. **Événements Stripe de remboursement partiel :** ignorés volontairement ; un remboursement partiel ne révoque pas Pro (choix à confirmer commercialement).

## 8. Score facturation

**84/100.** Logique locale complète, sûre, idempotente et bien testée par mocks ; note plafonnée par l'absence totale de validation réelle Stripe/Lemon Squeezy et par l'absence de portail API Lemon Squeezy.
