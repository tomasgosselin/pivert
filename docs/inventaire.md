# Connexion SSH, relevés et carte

Ce guide explique comment connecter un serveur, obtenir un relevé, lire la carte et essayer la simulation. [Présentation de PiVErt](../README.md)

## Inventaire SSH facultatif

Lance `Start.cmd` ou `pnpm start` en mode personnel. Dans l’onglet ouvert par le lanceur, choisis **Administration → Connexion SSH**. Le lien privé affiché dans le terminal autorise l’accès aux fonctions SSH du poste. Garde-le confidentiel, y compris sur les captures d’écran. Le navigateur retire ce lien de la barre d’adresse. La reprise après rechargement exige l’identifiant aléatoire de l’onglet et le cookie HttpOnly du serveur local. La clé de lancement reste hors du stockage du navigateur. Après arrêt du serveur, utilise son nouveau lien privé. Ces fonctions sont désactivées en mode équipe et dans le fichier HTML autonome.

Au lancement de PiVErt, le dernier profil SSH activé donne lieu à une nouvelle lecture avec la même identité et la même empreinte d’hôte. S’il était lié à un projet, seule la même révision de ce projet peut retrouver cet accès. Un import, une clé à usage unique et un profil simplement enregistré ne suffisent pas. **Déconnecter SSH** suspend la reprise et conserve le profil. Pour le retirer, choisis **Oublier cet hôte**.

1. Renseigne le nom DNS ou l’IPv4, le port SSH et le compte Linux du nœud. Le VMID d’OPNsense est facultatif.
2. Depuis une **console Proxmox de confiance**, relève l’empreinte publique de l’hôte avec [ssh-keygen](https://man.openbsd.org/ssh-keygen.1). Colle la ligne complète ou son champ `SHA256:…` dans le formulaire.

   ```sh
   ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256
   ```

3. Choisis l’identité. Le bouton **Lister les clés de l’agent** consulte l’agent local à ta demande. Si tu génères une clé, autorise sa partie publique sur le serveur avant la première lecture.
4. Clique sur **Connecter le nœud** ou **Lire l’inventaire** pour une clé à usage unique. Le connecteur exige une clé hôte Ed25519 et vérifie son empreinte avant de proposer l’identité choisie. Il n’essaie aucune autre clé. Si tu conserves le profil, PiVErt le mémorise uniquement après une lecture réussie. Chaque couple hôte et port possède un profil. En cas de rotation de la clé hôte, vérifie d’abord le changement sur la console puis utilise **Oublier cet hôte** pour saisir la nouvelle empreinte.

### Choisir une identité

| Mode | Fonctionnement |
| --- | --- |
| **Agent SSH** | L’[agent OpenSSH de Windows](https://learn.microsoft.com/fr-fr/windows-server/administration/openssh/openssh_keymanagement) ou celui de `SSH_AUTH_SOCK` sous Linux et macOS effectue la signature. PiVErt ne reçoit pas la clé privée. La conservation des clés dépend de l’agent. |
| **Coffre** | Choisis une phrase secrète unique de 14 à 512 caractères. **Générer une clé Ed25519** crée la clé sur le poste, sans fichier privé intermédiaire. **Importer une clé** accepte une clé privée OpenSSH Ed25519, ECDSA ou RSA d’au moins 2 048 bits, avec sa phrase si nécessaire. L’import ne change pas le fichier d’origine. |
| **Usage unique** | Colle une clé privée pour une seule lecture. PiVErt ne l’enregistre pas et ne crée aucun profil. Attention à l’historique du presse-papiers lors d’un collage. |

**Rouvrir le coffre SSH et OPNsense avec mon compte Windows** est coché par défaut. Lors du premier déverrouillage après la mise à jour, PiVErt protège une copie de la clé de chiffrement avec [DPAPI en mode CurrentUser](https://learn.microsoft.com/fr-fr/dotnet/api/system.security.cryptography.dataprotectionscope). La phrase du coffre et les phrases d’import ne sont pas sauvegardées. Une personne utilisant ta session Windows ouverte peut alors retrouver tes accès dans PiVErt. Sur un compte partagé, décoche cette option.

Avec cette option, le coffre reste ouvert pour la fenêtre privée et se rouvre au prochain lancement. **Verrouiller** retire la copie protégée et ferme le coffre commun. Sans l’option ou en cas d’échec de la protection Windows, la phrase reste nécessaire et le coffre se verrouille après 10 minutes d’inactivité.

**Définir un PIN** apparaît sous Windows quand le coffre est ouvert, dans **Connexion SSH** et dans **Accès et analyse** de Pili. Choisis 6 à 12 chiffres. PiVErt désactive alors la réouverture automatique et demande le PIN au lancement, après dix minutes d’inactivité et après **Verrouiller**. Si tu coches **Rouvrir le coffre SSH et OPNsense avec mon compte Windows** en saisissant le PIN, la réouverture automatique revient. **Utiliser la phrase** reste proposé à côté du PIN. **Modifier le PIN** permet de le changer ou de le retirer.

Le PIN n’est pas enregistré. PiVErt garde une copie chiffrée de la clé du coffre, que seuls le PIN et un secret aléatoire protégé par DPAPI peuvent ouvrir. Le fichier du coffre copié sur un autre poste ne permet donc pas d’essayer des PIN. Cinq erreurs de suite suppriment cette copie, même si PiVErt est relancé entre deux essais. Cette limite protège contre les essais dans PiVErt. Un programme lancé avec ton compte Windows peut lire le fichier et la contourner. Sur un poste partagé, garde la phrase seule.

Conserve ta phrase en lieu sûr et prévois un accès de secours indépendant. Retire les anciennes clés publiques côté Proxmox lors d’une révocation.

Le fichier `~/.pivert/ssh.sqlite` (ou `PIVERT_DATA_DIR/ssh.sqlite`) est séparé des projets. Le serveur local chiffre les clés et leurs noms avec [AES-256-GCM](https://nodejs.org/api/crypto.html) avant écriture. La clé de chiffrement est dérivée par [scrypt](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt) avec un sel aléatoire de 16 octets, N = 131 072, r = 8, p = 1. Chaque modification utilise un nouveau nonce de 12 octets. Les profils mémorisés restent lisibles localement et contiennent l’hôte, le port, le compte, le VMID éventuel, la méthode et les empreintes publiques. Pour sauvegarder le coffre, arrête PiVErt puis protège une copie du fichier. La sauvegarde des projets l’exclut.

### Suivre les modifications

Le plan décrit l’objet, les changements et les étapes. **Annuler** laisse l’hôte intact. **Appliquer** consomme le plan et lance les contrôles avant écriture. Si les données ont changé, relis l’état avant de préparer un autre plan. Une opération réserve l’invité concerné et, pour un clone, le VMID de destination. Tu peux agir sur un autre invité. PiVErt actualise l’inventaire après une opération.

**Activité** montre les opérations en cours et l’historique sur ce poste. Ouvre une ligne pour voir les étapes horodatées et les erreurs. Si PiVErt affiche **Non confirmé**, vérifie les tâches dans Proxmox ou les règles dans OPNsense avant toute nouvelle tentative. Le rechargement ne rejoue aucune commande.

Le journal `activity.sqlite` se trouve à côté de `ssh.sqlite` dans le dossier privé de PiVErt. Il conserve en clair des métadonnées d’infrastructure, dont les noms, identifiants, heures et certains paramètres modifiés comme les IPv4 et les VLAN. Protège ce dossier et ses sauvegardes. Le journal exclut les jetons, les clés, les fichiers Compose et les sorties brutes des commandes. Il est séparé des sauvegardes de projets.

### Portée de la lecture

La lecture détaillée est sélectionnée par défaut. Pour une clé limitée à la liste des ressources, désactive cette option. La lecture rapide exécute la commande fixe ci-dessous. Elle donne les ressources et les mesures disponibles. Les configurations réseau, les disques et le filtrage restent inconnus.

```sh
/usr/bin/pvesh get /cluster/resources --output-format json
```

Proxmox fournit cette liste de ressources y compris pour un hôte indépendant. PiVErt exige une réponse JSON comportant exactement un nœud. La page affiche les invités, leur état et les métriques CPU et mémoire disponibles. Le VMID choisi signale la VM OPNsense sans inspecter son système invité. Ces données restent séparées de la simulation. Pour les conserver, enregistre la carte dans **Mon parc**.

**Relevé détaillé par SSH** envoie uniquement [le script fourni avec PiVErt](../scripts/releve.py) à `/usr/bin/python3 -I -B - --live` sur le nœud. Le serveur lit ce script dans son installation. Le navigateur ne fournit jamais de code à exécuter. Cette option demande Python 3 et les droits de lecture nécessaires. Elle ajoute les configurations courantes des invités, les disques reconnus et une synthèse du filtrage. La lecture directe ajoute aussi les bridges du nœud, même inutilisés, et, pour les interfaces identifiées, les IPv4 configurées et les adresses actives IPv4 et IPv6 avec leurs préfixes connus. Pour une VM, la configuration dépend de cloud-init et l’adresse en service de l’agent QEMU et de la correspondance des adresses MAC. Une donnée inaccessible reste inconnue. Ce complément est exclu des projets et des exports de carte. La limite est de trois minutes et 2 Mio. Les configurations non lues et les trunks restent à vérifier.

Une clé restreinte à la liste des ressources peut uniquement donner cet inventaire limité, même si tu coches l’option détaillée. Garde cette restriction. Pour la cartographie, importe un relevé ponctuel ou utilise un profil HTTPS en lecture seule dans [Mon parc](parc.md). Le connecteur accepte aussi un rapport PiVErt filtré si la commande fixe du nœud en fournit déjà un. Ne délègue jamais un interpréteur Python privilégié à une clé dédiée.

### Préparer un accès réservé à l’inventaire

- Utilise un compte de service et une clé OpenSSH dédiés. Dans **Autoriser une clé dédiée sur Proxmox**, PiVErt propose une ligne restreinte pour le fichier `authorized_keys` du compte saisi. Vérifie la commande et les permissions avant de l’ajouter. Une clé déjà autorisée sans restriction conserve ses autres droits.
- [pvesh](https://github.com/proxmox/pve-docs/blob/master/pvesh.adoc) nécessite des droits root. Restreins la clé côté serveur à la seule commande d’inventaire, sans terminal ni redirection. Si tu délègues avec sudo, l’autorisation doit être limitée au chemin exact et aux arguments ci-dessus. Évite de déléguer tout `pvesh` ou un shell.
- Exemple d’options [OpenSSH pour une clé dédiée](https://man.openbsd.org/sshd.8#AUTHORIZED_KEYS_FILE_FORMAT) avec cette délégation déjà en place, à adapter aux chemins du serveur. Aucun fichier de l’hôte n’est modifié par PiVErt.

```text
restrict,command="/usr/bin/sudo -n /usr/bin/pvesh get /cluster/resources --output-format json" ssh-ed25519 CLE_PUBLIQUE_DEDIEE
```

### Compatibilité avec la configuration par fichier

Le connecteur historique reste indépendant. Ouvre **Lire via le fichier** si tu as déjà configuré `host.local.json`.

- Copie [host.example.json](../host.example.json) vers `host.local.json` à la racine et remplace les exemples. `host` est un nom DNS ou une IPv4. `port` et `opnsenseVmid` sont numériques. `identityFile` et `knownHostsFile` sont des chemins absolus sur le poste qui exécute Node.js. Le fichier est exclu de Git.
- Conserve les clés et les empreintes hors du dépôt. Vérifie l’empreinte de l’hôte par un canal de confiance avant de l’ajouter à `known_hosts`. Pour un port particulier, utilise l’entrée `[hôte]:port`.
- Le serveur utilise le client OpenSSH local, avec contrôle strict des empreintes et authentification par clé uniquement. Il ignore les alias du fichier SSH et refuse les invites interactives. Pour une clé protégée par phrase secrète, charge-la préalablement dans l’agent local accessible au processus. L’agent n’est pas transféré.
- Le navigateur ne fournit ni hôte, ni chemin, ni commande. Ce connecteur par fichier se limite à la lecture. Les requêtes d’inventaire sont limitées à une à la fois, à 15 secondes et à 2 Mio de sortie.

## Explorer ton propre hôte

Ouvre **Exploration**. Pour commencer ton dessin, choisis **Nouvelle carte → Partir de zéro** puis ajoute des zones. Pour partir de l’existant, importe directement un relevé. Chaque zone est repérée par son bridge et son tag VLAN éventuel. **Nouvelle carte → Reprendre l’exemple** charge une carte fictive.

![Carte d’exemple et identification de la VM OPNsense](exploration.png)

### Obtenir un relevé ponctuel

Tu n’as pas besoin de créer un compte PiVErt, de transmettre une clé privée ni de configurer `host.local.json` pour cette étape. Choisis l’une de ces méthodes.

1. **Depuis ta session d’administration sur le nœud.** Ouvre **Importer un relevé → Dans le terminal Proxmox**, examine [le script Python](../scripts/releve.py), copie-le dans ta session et colle le résultat JSON dans PiVErt. Tu peux aussi exécuter `python3 -I -B releve.py` si tu as copié le script sur le nœud. Cette méthode convient au fichier autonome.
2. **Depuis le poste d’administration.** Si tu disposes déjà d’un alias OpenSSH de confiance avec clé et empreinte vérifiée, remplace `mon-alias` par cet alias ou par `utilisateur@hote` et lance la commande ci-dessous depuis le projet avec Node.js 24.

```sh
node scripts/releve.mjs mon-alias
```

[Le programme local](../scripts/releve.mjs) utilise la configuration OpenSSH du poste et l’authentification par clé. Il transmet le script à l’entrée standard de Python 3 sur l’hôte, affiche les commandes de lecture sur le terminal, puis enregistre `inventory-pve-*.json` dans le dossier courant. Glisse ce fichier dans **Importer un relevé**. Le délai maximal est de trois minutes.

**Droits et confidentialité.** Les deux méthodes nécessitent Python 3 et les droits d’exécution de [pvesh](https://github.com/proxmox/pve-docs/blob/master/pvesh.adoc), normalement root. C’est une opération ponctuelle de l’administrateur. Une clé autorisée à lancer un interpréteur Python privilégié permettrait d’exécuter du code arbitraire. Ne délègue pas ce droit à PiVErt. Pour une intégration permanente, limite la clé côté serveur à une commande fixe comme décrit plus bas. Les fonctions de collecte ont été testées avec des données fictives.

Le collecteur consulte `/cluster/resources` puis la configuration courante de chaque CT et VM hors modèles. Il filtre les données sur l’hôte avant transmission. Le résultat contient le nom du nœud, les noms et identifiants des invités, les cartes, les bridges, les tags, la présence de trunks et les indicateurs de filtrage et de privilèges. Il ne contient pas les configurations brutes. Vérifie les noms avant de partager un export et conserve les fichiers dans un emplacement privé. Les fichiers JSON de relevé et de comparaison sont exclus de Git.

### Stockages et pare-feu hôte

![Test de capacité pour un nouveau disque CT](storage.png)

**Stockages** lit les [métriques en cache](https://github.com/proxmox/pve-manager/blob/master/PVE/API2Tools.pm) de `/cluster/resources`. La liste se limite aux stockages activés et visibles. Le collecteur évite les appels détaillés susceptibles [d’activer un stockage](https://github.com/proxmox/pve-storage/blob/master/src/PVE/Storage.pm) ou de [monter un partage NFS](https://github.com/proxmox/pve-storage/blob/master/src/PVE/Storage/NFSPlugin.pm). L’espace libre estimé est le total moins l’occupation de la dernière mesure. Une mesure absente reste inconnue. Vérifie les quotas, réservations, instantanés et pools partagés avant d’allouer de l’espace. La page teste le contenu `rootdir` pour un CT ou `images` pour une VM. Le relevé complet associe les disques Proxmox reconnus aux invités, sans chemins de volumes ni points de montage locaux.

**Pare-feu hôte** utilise les options de filtrage du centre de données et de l’hôte. Le collecteur résume [iptables-save et ip6tables-save](https://manpages.debian.org/trixie/iptables/iptables-save.8.en.html) et [nftables](https://manpages.debian.org/trixie/nftables/nft.8.en.html) directement sur le nœud. Les compteurs de règles couvrent toutes les tables visibles par outil. Les politiques affichées concernent les chaînes de filtrage d’entrée, de transit et de sortie. Les vues peuvent se recouper. Une politique ACCEPT peut suivre des règles de refus. Une commande indisponible affiche « Non lu ». Ce relevé ne teste aucun service et ne lit ni ne modifie les règles OPNsense. Le connecteur **Règles OPNsense** est indépendant.

Les règles brutes, adresses et commentaires du pare-feu restent sur le nœud. La carte proposée à ChatGPT exclut les données de stockage et les synthèses du pare-feu hôte, y compris depuis ces deux pages.

### Interpréter la carte

- **Affectations.** Confirme le rôle de la VM OPNsense. PiVErt traite chaque carte séparément. Les trunks et les configurations non lues restent à qualifier. On peut déplacer les cartes à la souris ou en ouvrant leur fiche.
- **Comparaison.** Déplacer une interface prépare une cible locale. Depuis un nœud connecté, **Vérifier et appliquer** ouvre la fiche réseau. Choisis **Utiliser la cible**, vérifie les valeurs puis confirme pour modifier Proxmox. Un écart signifie que le couple bridge et tag souhaité diffère du couple observé. Sans dessin préalable, les zones sont initialisées à partir du relevé. La concordance initiale n’atteste aucune conformité de sécurité.
- **Points à vérifier.** Les constats portent sur les [CT privilégiés](https://github.com/proxmox/pve-docs/blob/master/pct.adoc) et les cartes que [le filtrage Proxmox](https://github.com/proxmox/pve-docs/blob/master/pve-firewall.adoc) ne couvre pas. Proxmox n’écrit la clé `unprivileged` que pour un CT non privilégié et ne filtre que les cartes marquées `firewall=1`. Dans une configuration lue, une clé absente désigne donc un CT privilégié ou une carte non filtrée. Une configuration non lue reste inconnue. L’analyse ne vérifie pas l’exposition Internet, les services, les règles globales, le réseau physique ni le contenu des invités.
- **Durée de vie.** Une carte non enregistrée disparaît au rechargement ou à son remplacement. **Enregistrer** conserve une version dans **Mon parc**. Les profils planifiés enregistrent chaque relevé réussi. L’export de comparaison est un compte rendu descriptif. L’import conserve les zones d’un dessin libre mais remplace une carte d’exemple ou un relevé précédent. Le JSON brut de `pvesh get /cluster/resources --output-format json` est aussi accepté pour un inventaire limité sans information de carte. Limites de 2 Mio et 3 000 invités.

## Cartographier ton parc

| Ce que tu veux faire | Par où commencer |
| --- | --- |
| Examiner un hôte | [Importe un relevé JSON](#explorer-ton-propre-hôte) dans le fichier autonome ou configure une [collecte SSH locale](#inventaire-ssh-facultatif). |
| Préparer un changement réseau | Dans **Exploration**, déplace une interface sur le schéma pour [comparer le VLAN observé au VLAN souhaité](#interpréter-la-carte). |
| Suivre plusieurs sites | [Organise les projets par client et par site](parc.md), planifie les relevés et configure les notifications. |
| Documenter une intervention | [Exporte les cartes et les inventaires](parc.md#dossier-technique) en HTML, Excel, CSV ou Draw.io. |
| Partager les projets | [Héberge PiVErt en équipe](serveur.md) et attribue les accès par client ou par projet. |

Les cartes s’appuient sur les bridges et VLAN observés. Confirme les liaisons physiques et les trunks sur tes équipements. Les [opérations via API en équipe](operations.md) sont expérimentales et désactivées par défaut. Elles exigent une activation explicite, un administrateur en mode serveur, un profil autorisé et un jeton distinct.

![Dans la démo, cinq instances réparties sur deux hôtes utilisent le VLAN 20 sur vmbr0.](interconnexions.png)

## Essayer hors ligne

**Pourquoi le conteneur `portail` n’apparaît-il plus sur le VLAN 20 ?** Retrouve la réponse dans le parc fictif de trois hôtes. La démo fonctionne sans compte PiVErt ni connexion à Proxmox.

1. Télécharge le [ZIP Windows](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.zip). La démo autonome se trouve dans `PiVErt/dist/PiVErt.html`. Si tu as déjà compilé les sources, utilise `dist/PiVErt.html`.
2. Décompresse l’archive et ouvre **PiVErt.html** dans ton navigateur. Dans une bibliothèque vide, choisis **Mon parc → Charger le parc fictif**.
3. Sur la ligne **Démo · Services web**, ouvre **Versions · 14**. Compare les révisions 13 et 14 et repère la ligne `CT 102 · portail · net0`.

<details>
<summary>Voir la réponse</summary>

L’interface `net0` du conteneur est passée du VLAN 20 au VLAN 10. Dans **Mon parc → Interconnexions**, sélectionne le VLAN 10 pour retrouver `portail` sur l’hôte `pve-brux-01`.

</details>

## Essayer un déploiement simulé

![Vue d’ensemble de la simulation PiVErt](apercu.png)

1. Choisis **Ouvrir la simulation** en bas du menu. Dans **Déployer**, sélectionne **Nginx**, nomme le CT `vitrine-01` et garde la zone **Web**. **Quitter la simulation** te ramène à ta carte.
2. Sous **Accès réseau**, coche **Zone Management**, puis **Instances → caddy-proxy**.
3. Examine le plan. Caddy partage le VLAN du CT. Pour Management, une règle supplémentaire est prévue sur l’interface d’entrée d’OPNsense. Tu peux exporter un plan JSON avant de l’appliquer à la démo.
4. Ouvre **Topologie** et glisse `vitrine-01` dans **Applications**. Au clavier ou sur mobile, ouvre sa fiche, puis **Modifier**. Compare les adresses et les règles qui changent.
5. Ajoute une zone **Labo** dans **Zones réseau**, puis consulte **Règles d’accès** et **Historique**. Ce dernier permet d’exporter ou de réinitialiser la simulation.

## Périmètre du simulateur de déploiement

| Fonction | Comportement |
| --- | --- |
| Catalogue | 12 applications et une image personnalisée. Les modèles CT depuis OCI, Docker en VM et Compose en VM servent à construire un plan. |
| Réseau | Un bridge `vmbr0` compatible VLAN, des sous-réseaux IPv4 privés en /24 et une passerelle en .1 par zone. La plage de l’hôte `192.168.1.0/24` reste réservée. |
| Adresses | Première adresse disponible de .2 à .254 dans l’inventaire simulé, avec contrôle des collisions. |
| Accès | Un port TCP par service. Les autorisations portent sur une instance ou un sous-réseau entier. Le modèle suppose que le filtrage Proxmox est actif sur `net0` et que le trafic interzone traverse OPNsense sans NAT. |
| Cycle de vie | Création, modification, changement de zone, arrêt, démarrage et suppression simulés. Le plan tient compte des flux déclarés dans les deux sens et signale les droits hérités d’une zone. |
| Métriques | Données d’exemple. Les mini-courbes et la valeur CPU sont illustratives. Les comptes, la RAM des invités actifs et les disques alloués suivent la simulation. |
| Données | État local et 100 derniers événements dans `localStorage` par origine. Le comportement sous `file://` dépend du navigateur. Ne saisis aucun secret dans une image ou un champ de la démo. |

Les exports JSON sont descriptifs. La simulation ne télécharge aucune image, ne vérifie pas les registres et ne lance pas Compose. Les volumes, secrets, dépendances et prérequis réels restent à valider. Un CT OCI ne convient pas à toutes les images. Voir le [guide des conteneurs Proxmox](https://github.com/proxmox/pve-docs/blob/master/pct.adoc).

La simulation ne vérifie ni les équipements physiques ni l’ordre réel des règles, les routes, les états, le NAT, les autres ports, les sorties et IPv6. Elle ne configure ni DNS, ni certificats, ni reverse proxy. Une autorisation dans le plan décrit l’intention. Elle ne prouve pas qu’un flux réel passe ou qu’il est bloqué. Voir les [règles OPNsense](https://docs.opnsense.org/manual/firewall.html) et le [pare-feu Proxmox](https://github.com/proxmox/pve-docs/blob/master/pve-firewall.adoc).
