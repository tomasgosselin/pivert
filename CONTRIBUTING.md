# Contribuer à PiVErt

Commence par [la feuille de route](ROADMAP.md). Décris le problème avec des données fictives, crée une branche par sujet et garde les commits utilisables séparément. Documente les changements de format et accompagne-les de tests de compatibilité. Les contributions sont distribuées sous la licence AGPL-3.0-only du projet.

## Vérifier sa contribution

Avec Node 24, pnpm 11, Python 3 et Chrome, exécute depuis la racine du dépôt les commandes suivantes.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
python3 -B tests/collector_test.py
pnpm build
node server/index.mjs --check
pnpm test:browser
```

Sous Windows, le lanceur Python peut s’appeler `py -3`. Le parcours Playwright utilise un fournisseur d’identité fictif. Il doit fonctionner sans accès à un hyperviseur. Pour un autre navigateur installé, définis `PVE_MANAGER_BROWSER` sur son canal Playwright.

Vérifie les deux langues, les deux thèmes, le clavier et la vue mobile. Garde la démo autonome utilisable sans réseau. Les nouveaux connecteurs doivent filtrer les champs avant toute sauvegarde. Teste les refus et les données manquantes.

La version affichée vient de `package.json`. Mets à jour [le journal](CHANGELOG.md) et indique ce qui a été testé en environnement réel ou simulé. Pour toute question de confidentialité, consulte [SECURITY.md](SECURITY.md).
