# Conserver et retrouver une cartographie

Dans **Exploration**, importe un relevé ou dessine une carte. Clique sur **Enregistrer**. Nomme le projet, indique le nombre de versions à conserver (30 par défaut, de 1 à 1 000), puis choisis si Pivert doit aussi enregistrer tes modifications après une seconde d’inactivité. Un nouveau relevé détache la carte du projet ouvert pour éviter de remplacer le mauvais hôte.

**Mon parc** donne accès aux projets même après la fermeture du navigateur. Les cartes non enregistrées restent temporaires. La simulation de déploiement garde son propre historique.

- **Ouvrir** reprend la dernière version. **Versions** permet d’ouvrir une ancienne version sous forme de copie. L’original reste disponible.
- La flèche de téléchargement exporte la dernière version du projet en JSON. **Importer un projet** vérifie sa structure et en fait une copie avec sauvegarde automatique désactivée. Le fichier contient des données d’infrastructure. Conserve-le dans un emplacement privé.
- La corbeille supprime toutes les versions du projet après confirmation. La limite de rétention s’applique à chaque enregistrement.
- En cas de conflit entre deux onglets, choisis **Créer une copie** avant de rouvrir le projet actualisé.

## Regrouper plusieurs hôtes

Renseigne client, site, datacenter, cluster, dossier et étiquettes dans la fenêtre d’enregistrement. La recherche combine plusieurs mots, par exemple `Bruxelles postgres 104`. Le sélecteur client filtre aussi les totaux. Ces champs organisent des projets locaux et n’accordent aucun droit d’accès.

Le tableau de bord utilise le relevé le plus récent par nom de nœud dans un même client, site, datacenter et cluster. Donne un périmètre distinct aux hôtes homonymes. Une copie restaurée peut devenir le relevé le plus récent. Les totaux excluent les mesures inconnues. Chaque stockage déclaré partagé est compté une seule fois dans le cluster renseigné. La carte des segments communs rapproche les couples bridge et VLAN observés. Confirme les liens sur les commutateurs avant d’en déduire une connectivité.

## Connexion Proxmox en lecture seule

Sur le serveur, copie [connections.example.json](../connections.example.json) vers `connections.json` dans le dossier de données. Le fichier contient une liste de profils. Utilise un profil par nœud, même lorsque plusieurs profils partagent la même URL de cluster. Attribue à chaque profil un UUID indépendant (commande `node -p "crypto.randomUUID()"`). Garde cet identifiant et le nom du nœud stables. Le dossier de données est décrit ci-dessous.

Le champ `tokenEnv` désigne la variable d’environnement du processus Node contenant la valeur complète `utilisateur@realm!nom-du-jeton=secret`. Utilise un jeton de lecture dédié sur le périmètre à inventorier. Ne place aucune valeur secrète dans le fichier, le dépôt ou le navigateur. Fournis un chemin absolu dans `caFile` pour ton autorité privée au format PEM si nécessaire. Le certificat doit correspondre au nom DNS configuré.

Redémarre Pivert et clique sur **Mon parc → Connexions Proxmox → Actualiser le relevé**. Le serveur lit les [ressources du cluster](https://github.com/proxmox/pve-manager/blob/master/PVE/API2/Cluster.pm), les options de filtrage et les configurations courantes des invités. Il enregistre une version par lecture réussie en préservant les affectations manuelles pour les mêmes interfaces des mêmes invités. Une configuration inaccessible reste inconnue.

`everyMinutes` vaut 0 pour la lecture manuelle. De 1 à 10 080, le serveur effectue une lecture au démarrage puis à intervalle régulier tant qu’il tourne. Les lectures simultanées d’un profil sont exclues. Une panne conserve le dernier relevé. Une modification de droits peut changer les ressources visibles. Vérifie les droits avant de conclure à une suppression. Le réglage `keep` initialise la rétention. Désactive la planification avant de supprimer définitivement un projet synchronisé.

## Comparer deux relevés

Dans **Mon parc**, la flèche vers le haut ajoute un relevé JSON du même nœud à un projet existant. Les identifiants VMID, noms et types doivent toujours correspondre pour conserver les affectations manuelles. Les imports de projet restent indépendants.

Ouvre **Versions**. Sélectionne une date de référence puis la version à comparer. Les limites de mémoire et de disque sont exprimées en octets. Les changements de visibilité sont signalés par « ? ». Le graphique affiche les 120 dernières versions disponibles. Les points d’audit sont recalculés à partir des données conservées. La flèche de téléchargement dans la liste des projets exporte la version courante. **Exporter les écarts** conserve la comparaison en JSON.

## Emplacement

Avec le serveur Node, la bibliothèque se trouve dans `~/.pivert/projects.sqlite`. Pour changer de dossier, définis `PIVERT_DATA_DIR` avant le démarrage. Pour sauvegarder toute la bibliothèque, arrête Pivert et copie ce dossier. Pour restaurer, garde d’abord une copie du dossier courant puis redémarre avec le dossier sauvegardé. Protège ces données avec les permissions du système et le chiffrement du volume.

Avec le fichier HTML autonome ou Vite, IndexedDB est propre au navigateur et à l’origine du site. La disponibilité sous `file://` dépend du navigateur. Exporter une copie permet de changer de poste ou de navigateur. Les imports de simples relevés restent disponibles dans Exploration.
