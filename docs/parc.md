# Conserver et retrouver une cartographie

Dans **Exploration**, importe un relevé ou dessine une carte. Clique sur **Enregistrer**. Nomme le projet, indique le nombre de versions à conserver (30 par défaut, de 1 à 1 000), puis choisis si Pivert doit aussi enregistrer tes modifications après une seconde d’inactivité. Un nouveau relevé détache la carte du projet ouvert pour éviter de remplacer le mauvais hôte.

**Mon parc** donne accès aux projets même après la fermeture du navigateur. Les cartes non enregistrées restent temporaires. La simulation de déploiement garde son propre historique.

- **Ouvrir** reprend la dernière version. **Versions** permet d’ouvrir une ancienne version sous forme de copie. L’original reste disponible.
- La flèche de téléchargement exporte la dernière version du projet en JSON. **Importer un projet** vérifie sa structure et en fait une copie avec sauvegarde automatique désactivée. Le fichier contient des données d’infrastructure. Conserve-le dans un emplacement privé.
- La corbeille supprime toutes les versions du projet après confirmation. La limite de rétention s’applique à chaque enregistrement.
- En cas de conflit entre deux onglets, choisis **Créer une copie** avant de rouvrir le projet actualisé.

## Emplacement

Avec le serveur Node, la bibliothèque se trouve dans `~/.pivert/projects.sqlite`. Pour changer de dossier, définis `PIVERT_DATA_DIR` avant le démarrage. Pour sauvegarder toute la bibliothèque, arrête Pivert et copie ce dossier. Pour restaurer, garde d’abord une copie du dossier courant puis redémarre avec le dossier sauvegardé. Protège ces données avec les permissions du système et le chiffrement du volume.

Avec le fichier HTML autonome ou Vite, IndexedDB est propre au navigateur et à l’origine du site. La disponibilité sous `file://` dépend du navigateur. Exporter une copie permet de changer de poste ou de navigateur. Les imports de simples relevés restent disponibles dans Exploration.
