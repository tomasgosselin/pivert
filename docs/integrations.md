# Intégrations et outils de Pivert

## Ligne de commande

Les commandes s’exécutent sous le compte propriétaire du dossier de données. Le compte a accès à tout le parc. Les droits du système de fichiers protègent cette interface. Utilise `pnpm pivert` à la place de `node scripts/pivert.mjs` depuis les sources si tu le souhaites.

```sh
node scripts/pivert.mjs list
node scripts/pivert.mjs import releve.json
node scripts/pivert.mjs show UUID 2
node scripts/pivert.mjs diff UUID 1 2
node scripts/pivert.mjs export UUID dossier.zip
node scripts/pivert.mjs backup nouveau-dossier-prive
```

Le dernier appel crée un dossier neuf avec une copie SQLite cohérente et les fichiers de configuration connus présents dans `PIVERT_DATA_DIR`. Il peut contenir des identifiants, empreintes de mots de passe et secrets TOTP. Chiffre ce dossier. Les variables d’environnement, certificats externes, clés SSH et sessions ne sont pas inclus. Pour restaurer le serveur arrêté, démarre-le avec le dossier de sauvegarde comme nouveau dossier de données et les secrets d’origine. Teste d’abord la copie avec `list`.

## API REST en lecture seule

Le serveur peut publier [l’API v1](openapi.json) avec un jeton distinct. Définis `PIVERT_API_TOKEN` avec au moins 32 caractères aléatoires et `PIVERT_API_PROJECTS` avec les UUID autorisés séparés par des virgules. Sans liste explicite aucun projet n’est autorisé. Envoie `Authorization: Bearer …` par HTTPS ou en boucle locale. Ces appels donnent accès à des renseignements privés et ne lancent aucune opération sur les nœuds.

Les listes interrogent directement l’index des projets autorisés. Un UUID donne accès à toutes les révisions conservées pour ce projet. Les réponses excluent les données globales du cluster, les comptes et permissions et les historiques PBS. Le détail des [données partagées et des règles de configuration](serveur.md) s’applique également aux versions existantes.

## Inventaires et exports d’automatisation

Le dossier ZIP de **Mon parc → Rapports** contient dans `integrations/` les fichiers suivants.

- `ansible-inventory.yml` contient les invités avec une réservation ou une adresse d’équipement dont le nom correspond exactement au nom de l’invité. Les alias combinent UUID et VMID. Vérifie les cibles avec `ansible-inventory -i ansible-inventory.yml --list`.
- `pivert.tfvars.json` fournit la variable `pivert_projects` pour Terraform ou OpenTofu. Chaque projet décrit le nœud et ses invités. Les valeurs sont des entrées pour tes modules.
- `dns.zone` contient les enregistrements A et AAAA du plan IPAM, sans plages DHCP. Vérifie les domaines relatifs, la zone cible et les collisions avant import dans ton gestionnaire DNS.

Une adresse d'automatisation exige un nom d'invité unique et une seule réservation ou adresse d'équipement correspondante dans le projet. Un nom ambigu ou une passerelle seule ne produit aucune cible Ansible et donne une adresse nulle pour Terraform. Les enregistrements DNS suivent les règles du plan IPAM.

## Sources facultatives

Copie uniquement les entrées utiles de [l’exemple](../integrations.example.json) dans `integrations.json` sous le dossier de données. Vérifie les URL et place les secrets dans les variables indiquées. Pour chaque service, sélectionne **Mon parc → Connexions et alertes → Intégrations** puis son nom. Pivert effectue un GET vers l’URL complète configurée sans suivre de redirection et limite l’aperçu à 200 lignes de la première réponse. Aucun appel n’est déclenché par l’import d’un projet.

| Type | Champs affichés |
| --- | --- |
| [NetBox](https://netboxlabs.com/docs/netbox/integrations/rest-api/) | Adresse, statut et nom DNS. Pour les anciens jetons, ajoute `"legacy":true`. |
| [Home Assistant](https://developers.home-assistant.io/docs/api/rest/) | Entité, état et dernier changement |
| Uptime Kuma | Numéro du moniteur, dernier état et heure dans les données de la page de statut |
| [Caddy](https://caddyserver.com/docs/api) | Serveur HTTP, adresses d’écoute et nombre de routes. Garde l’API d’administration en boucle locale. |
| json | Champs scalaires sélectionnés dans un tableau d’objets |

Une extension communautaire de type `json` déclare un nom, une URL et une liste de 1 à 8 champs. Examine les domaines et les données renvoyées avant de lui attribuer un secret. Aucune extension n’exécute de code téléchargé.

## Modèles communautaires

Dans **Catalogue**, charge [le manifeste de démonstration](../catalog.example.json). Les applications apparaissent pour la session en cours dans le simulateur. Un manifeste contient jusqu’à 50 entrées avec identifiant, nom, description, image, moteur, CPU, RAM, disque et port. Les commandes et secrets sont exclus. L’administration réelle utilise exclusivement les modèles préinstallés dans les profils serveur.
