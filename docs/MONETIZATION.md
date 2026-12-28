# Financement de REPORADAR

REPORADAR reste disponible sous licence MIT. L’installation locale conserve ses fonctionnalités par défaut (`ENFORCE_PLANS=false`). La communauté peut utiliser, modifier et redistribuer le logiciel selon les termes de la licence.

## Modèle proposé

1. **Communauté** — application locale gratuite, documentation et contributions ouvertes.
2. **Licence Pro locale facultative** — une licence Pro débloque des limites plus élevées et les exports avancés sur l’instance locale de l’utilisateur. L’état de licence est stocké localement dans SQLite (`license_state`) et ne change qu’après un webhook signé et vérifié du prestataire configuré.
3. **Accompagnement** — prestations ponctuelles d’installation, de formation et de personnalisation.
4. **Parrainage** — soutien volontaire des mainteneurs via GitHub Sponsors, après activation d’un profil éligible.

## Offre locale Free / Pro

| Plan | Prix indicatif | Contenu réellement appliqué quand `ENFORCE_PLANS=true` |
|---|---|---|
| **Free** | 0 € | Toutes les fonctionnalités de base : recherche, Intelligence, Trend Detector, collections (3 max), digests sauvegardés (3 max, 5 dépôts par digest, 20 dépôts par sync), exports Markdown/JSON des collections et Markdown/X/TXT des digests ; pas de CSV, pas de HTML/LinkedIn, pas de sponsor, pas d’enrichissement Ollama. |
| **Pro** | 15 € / mois (hypothèse à valider) | Collections jusqu’à 50, digests sauvegardés jusqu’à 100 (20 dépôts max par digest, 50 par sync), sortie HTML + LinkedIn, marque blanche/sponsor, export CSV, enrichissement Ollama optionnel. |

Aucune fonctionnalité non implémentée (accès API, espaces d’équipe, rapports planifiés) n’est annoncée. Les plans `team` ont été retirés.

## Prestataires de paiement (Stripe et Lemon Squeezy)

- **Stripe** : `STRIPE_WEBHOOK_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_PRICE_PRO`; endpoints webhook `POST /api/billing/webhooks/stripe`, checkout `POST /api/billing/checkout`, portail `POST /api/billing/portal`.
- **Lemon Squeezy** : `LEMON_SQUEEZY_WEBHOOK_SECRET`, `LEMON_SQUEEZY_VARIANT_PRO`, `LEMON_SQUEEZY_STORE_SLUG`; endpoint `POST /api/billing/webhooks/lemon-squeezy`.
- **Liens hébergés statiques** : `CHECKOUT_URL_PRO`, `BILLING_PORTAL_URL`. `CHECKOUT_URL_PRO` remplace le lien Lemon Squeezy généré (à privilégier : copiez le lien « Share » du produit depuis le tableau de bord). Avec Stripe, il ne sert qu’en l’absence de `STRIPE_SECRET_KEY`.

Les webhooks sont vérifiés (HMAC), idempotents, protégés contre les événements hors séquence, et les remboursements complets révoquent la licence. Les événements d’un autre produit, d’un autre client ou d’un autre abonnement du même compte sont ignorés. Sans configuration, les endpoints de checkout/portail répondent `503` et l’application reste en plan Free (ou toutes fonctionnalités débloquées si `ENFORCE_PLANS=false`).

## Limites connues

- La vérification en direct chez Stripe / Lemon Squeezy (vrais paiements, remboursements, renouvellements) n’a pas été exécutée : elle nécessite des comptes et secrets de test réels (`BLOCKED BY EXTERNAL REQUIREMENT`). Seuls des tests avec charges utiles signées et API mockées ont été exécutés.
- Un remboursement Stripe ne précise pas le produit : si le même client achète un autre produit sur le même compte, son remboursement complet révoque aussi la licence.
- Le lien Lemon Squeezy généré à partir de `LEMON_SQUEEZY_VARIANT_PRO` n’a pas été vérifié sur une vraie boutique.
- La licence est locale à une installation : elle n’est pas vérifiée en ligne à chaque démarrage.
- La validation commerciale (prix, demande) reste à faire avant toute commercialisation.

## Références

- [Open Source Initiative — usages commerciaux des logiciels open source](https://opensource.org/faq)
- [GitHub Sponsors — frais et conditions de paiement](https://docs.github.com/en/sponsors/sponsoring-open-source-contributors/about-sponsorships-fees-and-taxes)
