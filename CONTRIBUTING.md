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

## Compiler et lancer les sources

Si tu disposes du fichier compilé `dist/PiVErt.html`, ouvre-le directement dans un navigateur récent. Il embarque l’interface, les polices et les icônes. Cette version ne demande aucun serveur et n’accède pas au réseau.

Pour construire le projet à partir des sources, utilise Node.js 24 et pnpm 11. Les commandes suivantes s’exécutent à la racine du projet.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
pnpm start
```

Ouvre le lien privé affiché par `pnpm start`. Le serveur personnel écoute sur `127.0.0.1`. À l’ouverture, il donne au navigateur un cookie de session HttpOnly pour l’API locale. Ce cookie cesse de fonctionner au redémarrage du serveur. L’utilisation des clés SSH requiert en plus l’onglet du lien privé, y compris pour `host.local.json`. La variable `PVE_MANAGER_PORT` permet de changer le port. Réserve ce mode à un poste de confiance. Pour accueillir plusieurs utilisateurs, configure le [mode serveur avec authentification](docs/serveur.md) derrière un proxy HTTPS.

Le thème sombre et le français sont activés au premier démarrage. Le navigateur mémorise le thème, la langue et le dernier modèle choisi pour cette adresse locale.

## Fabriquer les paquets et s’orienter dans le code

Pour fabriquer le MSI, l’exécutable portable et le ZIP Windows x64 à partir des sources, lance `pnpm build`, puis `.\scripts\portable.ps1` dans PowerShell sous Windows. Le script vérifie l’empreinte SHA-256 et la signature du binaire [Node.js 24.24.0](https://nodejs.org/dist/v24.24.0/), inclut uniquement les fichiers prévus et teste le serveur en boucle locale. Les trois fichiers se trouvent dans `dist`. La compilation utilise le compilateur .NET Framework x64 de Windows et contrôle l’empreinte des paquets NuGet WebView2 et WiX. La validation du MSI utilise le service Windows Installer. Utilise le paramètre `-ArchiveName` pour choisir un autre nom et conserver l’archive précédente. Le [guide de distribution](docs/distribution.md) décrit les autres plateformes.

```sh
pnpm dev
pnpm check
pnpm test
pnpm build
pnpm test:browser
python3 -B tests/collector_test.py
```

`pnpm dev` lance uniquement l’interface Vite. Les tests Node et Playwright couvrent notamment les profils, les refus d’accès, les signatures SSH, le verrouillage et l’intégrité du coffre. Les tests SSH utilisent des clés jetables, un agent isolé et un serveur SSH en boucle locale. Les tests navigateur utilisent Chrome installé avec un profil éphémère et un fournisseur OpenAI simulé. Choisis un autre navigateur compatible avec la variable `PVE_MANAGER_BROWSER`, par exemple `msedge`. Les captures sont dans `.reports/`.

- [src/model.ts](src/model.ts) contient l’inventaire fictif, les validations et le calcul des changements.
- [src/catalog.ts](src/catalog.ts) décrit les modèles proposés.
- [src/exploration.ts](src/exploration.ts) valide les relevés, rapproche les cartes et construit les constats.
- [src/assistant-data.ts](src/assistant-data.ts) filtre les champs et valide les propositions de simulation.
- [src/assistant.tsx](src/assistant.tsx) affiche le panneau et l’aperçu avant envoi.
- [server/pili.mjs](server/pili.mjs) déclare les fonctions de lecture et [server/inspection.mjs](server/inspection.mjs) filtre les résultats.
- [server/assistant.mjs](server/assistant.mjs) gère les sessions locales et le contrôle des requêtes.
- [server/openai.mjs](server/openai.mjs) gère OAuth, la vérification d’identité, les modèles et les réponses en flux.
- [server/inventory.mjs](server/inventory.mjs) normalise le relevé et prend en charge le connecteur par fichier.
- [server/ssh.mjs](server/ssh.mjs) utilise l’agent, le [coffre local](server/ssh-vault.mjs) ou une clé à usage unique.
- [server/app.mjs](server/app.mjs) expose le serveur local et son API.
- [scripts/standalone.mjs](scripts/standalone.mjs) produit la démo autonome après compilation.
