# Conserver et retrouver une cartographie

Dans **Exploration**, importe un relevé ou dessine une carte. Clique sur **Enregistrer**. Nomme le projet, indique le nombre de versions à conserver (30 par défaut, de 1 à 1 000), puis choisis si Pivert doit aussi enregistrer tes modifications après une seconde d’inactivité. Un nouveau relevé détache la carte du projet ouvert pour éviter de remplacer le mauvais hôte.

**Mon parc** donne accès aux projets même après la fermeture du navigateur. Les cartes non enregistrées restent temporaires. La simulation de déploiement garde son propre historique.

- **Ouvrir** reprend la dernière version. **Versions** ouvre une ancienne version sous forme de copie en mode personnel ou administrateur. Les autres comptes consultent les anciennes versions en lecture seule. L’original reste disponible.
- La flèche de téléchargement exporte la dernière version du projet en JSON. **Importer un projet** vérifie sa structure et en fait une copie avec sauvegarde automatique désactivée. Le fichier contient des données d’infrastructure. Conserve-le dans un emplacement privé.
- La corbeille supprime toutes les versions du projet après confirmation. La limite de rétention s’applique à chaque enregistrement.
- En cas de conflit entre deux onglets, choisis **Créer une copie** si ton rôle le permet. Un éditeur peut exporter le relevé de comparaison avant de recharger le projet actualisé.

La copie reprend les adresses, les réglages d’audit, le relevé d’infrastructure et les tests de restauration de la révision choisie. Elle démarre à la première révision avec un nouvel UUID et la sauvegarde automatique désactivée. Vérifie le champ client avant de l’enregistrer.

Une collecte qui ne peut pas lire les interfaces d'un invité conserve ses affectations manuelles dans le champ facultatif `board.pendingMoves`. La carte indique toujours que les interfaces sont inconnues. L'affectation est reprise si le VMID, le type, le nom et l'interface correspondent lors du prochain relevé complet. Une interface effectivement supprimée perd son affectation. Les versions antérieures de Pivert ignorent ce champ et ne le conservent pas lors d'un nouvel enregistrement.

## Regrouper plusieurs hôtes

Renseigne client, site, datacenter, cluster, dossier et étiquettes dans la fenêtre d’enregistrement. La recherche combine plusieurs mots, par exemple `Bruxelles postgres 104`. Le sélecteur client filtre aussi les totaux. En mode personnel, ces champs organisent les cartes. En [mode équipe](serveur.md), le champ client détermine aussi les droits des comptes autorisés par client. Seul un administrateur peut le modifier. Les droits accordés par UUID restent attachés au projet.

Le tableau de bord utilise le relevé le plus récent par nom de nœud dans un même client, site, datacenter et cluster. Donne un périmètre distinct aux hôtes homonymes. Une copie restaurée peut devenir le relevé le plus récent. Les totaux excluent les mesures inconnues. Chaque stockage déclaré partagé est compté une seule fois dans le cluster renseigné. La carte des segments communs rapproche les couples bridge et VLAN observés. Confirme les liens sur les commutateurs avant d’en déduire une connectivité.

## Connexion Proxmox en lecture seule

Sur le serveur, copie [connections.example.json](../connections.example.json) vers `connections.json` dans le dossier de données. Le fichier contient une liste de profils. Utilise un profil par nœud, même lorsque plusieurs profils partagent la même URL de cluster. Attribue à chaque profil un UUID indépendant (commande `node -p "crypto.randomUUID()"`). Garde cet identifiant et le nom du nœud stables. Le dossier de données est décrit ci-dessous.

Le champ `tokenEnv` désigne la variable d’environnement du processus Node contenant la valeur complète `utilisateur@realm!nom-du-jeton=secret`. Utilise un jeton de lecture dédié sur le périmètre à inventorier. Ne place aucune valeur secrète dans le fichier, le dépôt ou le navigateur. Fournis un chemin absolu dans `caFile` pour ton autorité privée au format PEM si nécessaire. Le certificat doit correspondre au nom DNS configuré.

Redémarre Pivert et clique sur **Mon parc → Connexions et alertes → Connexions Proxmox → Actualiser le relevé**. Le serveur lit les [ressources du cluster](https://github.com/proxmox/pve-manager/blob/master/PVE/API2/Cluster.pm), les options de filtrage et les configurations courantes des invités. Il enregistre une version par lecture réussie en préservant les affectations manuelles pour les mêmes interfaces des mêmes invités. Une configuration inaccessible reste inconnue.

`everyMinutes` vaut 0 pour la lecture manuelle. De 1 à 10 080, le serveur effectue une lecture au démarrage puis à intervalle régulier tant qu’il tourne. Les lectures simultanées d’un profil sont exclues. Une panne conserve le dernier relevé. Une modification de droits peut changer les ressources visibles. Vérifie les droits avant de conclure à une suppression. Le réglage `keep` initialise la rétention. Désactive la planification avant de supprimer définitivement un projet synchronisé.

Si un profil déclare un client différent du projet existant, la synchronisation se bloque et conserve la dernière révision. Après un transfert volontaire, vérifie les deux clients, les droits par UUID et les destinataires des rapports. Aligne le profil et le projet avant de redémarrer.

## Comparer deux relevés

Dans **Mon parc**, la flèche vers le haut ajoute un relevé JSON du même nœud à un projet existant. Les identifiants VMID, noms et types doivent toujours correspondre pour conserver les affectations manuelles. Les imports de projet restent indépendants.

Ouvre **Versions**. Sélectionne une date de référence puis la version à comparer. Les limites de mémoire et de disque sont exprimées en octets. Les changements de visibilité sont signalés par « ? ». Le graphique affiche les 120 dernières versions disponibles. Les points d’audit sont recalculés à partir des données conservées. La flèche de téléchargement dans la liste des projets exporte la version courante. **Exporter les écarts** conserve la comparaison en JSON.

## Supervision

La liste affiche les dernières mesures du nœud. Déplie les jauges pour lire les mesures de ses invités. Quand un administrateur laisse **Mon parc** visible sans dialogue ouvert, le navigateur vérifie les révisions toutes les 30 secondes. Si rien n’a changé, il conserve les résumés déjà reçus. La fréquence de collecte effective dépend du profil.

Les séries se trouvent dans **Versions**. Le calcul du débit exige les mêmes couples type et VMID, des compteurs connus et une durée positive. Les anciennes mesures sans liste d’identifiants, les changements de population et les baisses de compteur agrégé donnent un débit inconnu. Un redémarrage individuel ou la réutilisation d’un VMID peut encore fausser le total.

Les estimations de saturation reposent sur une régression linéaire de 3 à 120 mesures couvrant au moins 24 h. Une évolution de capacité rend la projection moins fiable. Un faible usage instantané mérite d’être vérifié sur la durée avant tout redimensionnement.

Copie [notifications.example.json](../notifications.example.json) dans le dossier de données sous le nom `notifications.json`, puis redémarre le serveur. Les seuils en pourcentage s’appliquent aux collectes REST. Chaque volume est évalué séparément. Le journal garde les 500 événements les plus récents. Les incidents identiques sont dédoublonnés pendant l’exécution du processus. Un échec de lecture ne prouve pas une panne de l’hôte. Vérifie aussi les droits et le certificat.

- Les périodes de maintenance prennent la forme `{"from":"2027-01-02T09:00:00Z","until":"2027-01-02T11:00:00Z"}`, avec un champ `id` facultatif pour limiter le silence à un profil. Les événements restent visibles dans le journal.
- Dans `reports`, indique `["daily","weekly"]` pour activer les synthèses à la première vérification puis toutes les 24 h et tous les 7 jours. Pivert doit rester en marche.
- `channels` est une liste vide par défaut. Chaque canal activé reçoit les événements et les synthèses, y compris les noms de projets et certains identifiants. Ajoute `ids` avec une liste d’UUID pour réserver un canal à des projets précis. Sans cette liste, le canal couvre tout le parc.

Un canal avec `"ids":[]` ne reçoit rien. Utilise `ids` au pluriel. Une valeur nulle, une chaîne ou une liste contenant un UUID invalide bloque la configuration. L'absence de `ids` conserve la diffusion à tout le parc.

Exemples de canaux à sélectionner selon tes besoins. Les valeurs des variables d’environnement restent sur le serveur.

```json
[
  {"type":"webhook","urlEnv":"PIVERT_HOOK"},
  {"type":"discord","urlEnv":"PIVERT_DISCORD"},
  {"type":"teams","urlEnv":"PIVERT_TEAMS"},
  {"type":"telegram","tokenEnv":"PIVERT_TELEGRAM","chatId":"12345"},
  {"type":"email","host":"smtp.example.net","port":465,"user":"pivert","passwordEnv":"PIVERT_SMTP","from":"pivert@example.net","to":"admin@example.net"}
]
```

Les webhooks attendent une URL HTTPS. Le canal Teams utilise une carte adaptative. Le canal SMTP demande TLS. Teste sur un destinataire de laboratoire avant de configurer des alertes de production.

Un état absent ou inconnu ne clôt pas un incident ouvert. Un rétablissement exige une nouvelle observation favorable. Un incident sur une ressource retirée du périmètre peut donc rester en mémoire jusqu’au redémarrage du service.

### Prometheus et Grafana

Définis `PIVERT_METRICS_TOKEN` avec un secret aléatoire d’au moins 24 caractères. Le point `GET /metrics` exige `Authorization: Bearer …`. Utilise la cible `127.0.0.1:4310` sur le poste local avec `authorization.credentials_file` dans Prometheus. Les séries portent l’UUID du projet. Importe [le tableau de bord Grafana](grafana.json) et sélectionne ta source Prometheus.

Le serveur réutilise les mesures enregistrées compatibles avec ses règles d’audit et recalcule les anciennes au besoin. Le jeton Prometheus donne accès aux métriques de tout le parc. Les limites par client de l’interface ne s’appliquent pas à cette collecte.

## Dossier technique

Dans **Mon parc**, sélectionne le client et vérifie les projets retenus. Clique sur **Rapports**. La sélection porte sur les projets entiers, y compris les instances qui ne correspondent pas au terme de recherche. Le titre et le logo sont propres à ce rapport. **Imprimer / PDF** ouvre la boîte d’impression du navigateur. Sélectionne « Enregistrer au format PDF » pour obtenir un fichier.

Le dossier ZIP contient une page HTML autonome, un classeur Excel, des CSV et les schémas cibles par projet en SVG, Mermaid et Draw.io. PNG est disponible séparément pour les cartes de moins de 16 000 pixels de haut. Les inconnues restent visibles.

Pour joindre le dossier d’un projet aux synthèses quotidiennes ou hebdomadaires, ajoute explicitement `"attachReport":true` à un canal e-mail. Vérifie sa liste `ids` et ses destinataires. Le dossier contient les noms et la topologie interne.

La version serveur prépare le ZIP en arrière-plan dans le navigateur. Fermer la fenêtre des rapports pendant cette opération annule la création. Le fichier autonome calcule le ZIP directement dans la page. Pour un grand parc, l’interface peut prendre quelques instants à répondre.

## Cluster et Proxmox Backup Server

Les informations globales décrites ici sont réservées aux administrateurs et au mode personnel. Les lecteurs et éditeurs conservent les [informations locales du projet](serveur.md#données-dun-cluster-partagé) et le journal des tests de restauration. Les pièces jointes périodiques utilisent aussi cette vue limitée.

Après une collecte REST, ouvre **Cluster et sauvegardes**. Le serveur lit l’état du cluster, le quorum, les politiques de sauvegarde, la version du nœud et le nombre de mises à jour déjà en cache. Les états HA disponibles figurent à côté des invités dans les mesures. Le champ facultatif `"auditUsers":true` conserve aussi les identifiants des comptes et les entrées ACL visibles dans les versions. Ces données ne suffisent pas à déterminer tous les droits effectifs.

Pour [PBS](https://github.com/proxmox/proxmox-backup/blob/master/docs/user-management.rst), ajoute cet objet au profil correspondant dans `connections.json`.

```json
"pbs": {
  "url": "https://pbs.example.net:8007",
  "datastore": "backup",
  "namespace": "atelier",
  "age": 7,
  "tokenEnv": "PIVERT_PBS_TOKEN"
}
```

Le secret PBS a la forme `utilisateur@pbs!jeton:secret`. Utilise le namespace de ce cluster pour éviter les collisions de VMID. Omettre `namespace` sélectionne la racine. Le champ `caFile` est également disponible. Seuls type, VMID, date, taille et état de vérification des sauvegardes VM et CT sont conservés. Une lecture indisponible reste inconnue. La somme des dernières tailles connues donne un ordre de grandeur avant déduplication et compression. Elle exclut les données de taille inconnue.

Le journal des restaurations enregistre les résultats déclarés par l’opérateur, avec une limite de 100 tests par projet. Le contrôle automatique d’intégrité PBS est distinct de ces tests.

## Travail en équipe

Consulte [l’installation serveur](serveur.md) pour les comptes, les groupes, le second facteur et le partage avec un client.

## IPAM et OPNsense

Ouvre **IPAM** dans une fiche du parc. Associe un segment à un réseau CIDR aligné. Ajoute réservations, plages DHCP, équipements, routeurs et dépendances, puis **Enregistrer le plan**. Les adresses sont normalisées en IPv4 ou IPv6. Les doublons et intersections de plages sont contrôlés par segment. La vérification entre projets porte sur les cartes visibles du même client et du même site. Elle ne verrouille pas le réseau réel. Le classeur inclut un onglet IPAM.

Dans un profil REST, le champ facultatif `routers` accepte jusqu’à 16 entrées de la forme `{"name":"OPN-01","url":"https://opn.example.net","tokenEnv":"PIVERT_OPN_TOKEN"}`. Place la paire `clé:secret` dans cette variable côté serveur. Un chemin absolu `caFile` est accepté. Le connecteur consulte la [vue d’ensemble des interfaces OPNsense](https://docs.opnsense.org/development/api/core/interfaces.html) avec un GET. L’écran IPAM distingue les interfaces lues du plan manuel. Aucun bail ni règle n’est écrit.

## Opérations

Le [guide des opérations](operations.md) décrit les profils autorisés, les validations et le suivi d’une tâche. Le mode personnel se limite à la prévisualisation.

## Analyse de plusieurs projets

Copie [models.example.json](../models.example.json) vers `models.json` dans le dossier de données. Le fournisseur `ollama` utilise [l’API de conversation](https://docs.ollama.com/api/chat) sans flux. Adapte le modèle à celui que tu as installé. Une autre entrée de type `compatible` peut pointer vers une URL HTTPS complète de conversation compatible avec le format Chat Completions et un champ `keyEnv` désignant le secret côté serveur.

Après redémarrage, ouvre **Mon parc → Analyse IA**. Sélectionne jusqu’à 12 projets, choisis l’objectif et vérifie le JSON avant envoi. Les noms, adresses et identifiants sont exclus. Les métriques, relations, types et VLAN peuvent révéler la structure de ton infrastructure. Le modèle reçoit la dernière révision et les types de changements depuis la précédente. Le résultat est du texte sans outil d’exécution.

Pour limiter l’IA à la machine locale, définis `PIVERT_LOCAL_AI=yes`. Pivert refuse les services externes, les modèles marqués cloud et la connexion ChatGPT. Utilise un modèle réellement installé localement et désactive la connectivité externe du service d’inférence pour une exécution isolée. Cette option ne désactive pas les autres intégrations du serveur.

## Automatisation

Consulte [le guide des intégrations](integrations.md) pour l’API REST, la CLI, la sauvegarde, les inventaires Ansible, les variables Terraform et les connecteurs.

## Distribution

Retrouve les instructions pour les [archives portables, Docker, LXC et la démo autonome](distribution.md).

## Mesures en direct et audit

Dans **Mon parc**, ouvre **Connexions et alertes → Connexions Proxmox → Mesures en direct**. Une session administrateur interroge les ressources du nœud toutes les dix secondes lorsque la fenêtre est visible. Les trente derniers points restent en mémoire. La fermeture arrête le suivi et le relevé ne crée aucune nouvelle version. Les volumes réseau sont des compteurs cumulés. La tendance entre deux versions se trouve dans **Versions**.

Le bouton **Audit** d’un projet permet de sélectionner les VLAN autorisés, le traitement des ports non tagués, les informations de filtrage manquantes, le seuil de mises à jour et la revue des comptes. Une permission globale ou un droit associé à un compte désactivé appelle une vérification humaine. L’audit ne modifie aucun droit. Chaque sauvegarde conserve ses règles et ses résultats sont recalculés pour l’historique et les exports. Un inventaire incomplet limite les vérifications possibles.

## Essai sans serveur

Ouvre `dist/Pivert.html` puis **Mon parc** dans une bibliothèque vide. **Charger le parc fictif** crée en une transaction trois hôtes et deux clients avec quatorze jours d’historique dans ce navigateur. Les adresses, compteurs, dates de sauvegarde et changements sont fictifs. Aucun appel réseau n’est nécessaire. Les fonctions de serveur sont accessibles en démarrant Pivert séparément.

**Interconnexions** rapproche uniquement les ports dont le bridge et le VLAN sont connus dans un même périmètre client, site, datacenter et cluster. Sélectionne un segment pour retrouver ses hôtes, VM, conteneurs et interfaces. Clique sur un hôte pour ouvrir sa carte. Une correspondance ne valide pas le câblage ni les trunks. Le filtrage par site ou client agit aussi sur la carte.

## Emplacement

Avec le serveur Node, la bibliothèque se trouve dans `~/.pivert/projects.sqlite`. Pour changer de dossier, définis `PIVERT_DATA_DIR` avant le démarrage. Pour sauvegarder toute la bibliothèque, arrête Pivert et copie ce dossier. Pour restaurer, garde d’abord une copie du dossier courant puis redémarre avec le dossier sauvegardé. Protège ces données avec les permissions du système et le chiffrement du volume.

Avec le fichier HTML autonome ou Vite, IndexedDB est propre au navigateur et à l’origine du site. La disponibilité sous `file://` dépend du navigateur. Exporter une copie permet de changer de poste ou de navigateur. Les imports de simples relevés restent disponibles dans Exploration.
