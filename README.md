# ![PiVErt — Your Proxmox VE network, mapped.](docs/brand/banner.png)

**Déploie une application Docker sur Proxmox VE depuis ton poste.** Choisis l’application, le nom du CT, sa zone et les machines ou réseaux autorisés. PiVErt crée le CT, installe Docker et applique les règles Proxmox et OPNsense nécessaires. Dans **Instances → Gérer**, tu peux ensuite modifier les ressources et le réseau, ajouter une clé SSH, ouvrir une console, prendre un snapshot ou créer un clone.

[**Installer la version stable**](https://github.com/tomasgosselin/pivert/releases/latest) · [Guide de gestion](docs/distribution.md#administrer-un-nœud) · [Essayer hors ligne](#essayer-hors-ligne) · [English quick start](#english-quick-start) · [Compiler les sources](#fichier-autonome-et-lancement-depuis-les-sources)

## Démarrage rapide sur Windows x64

Depuis la 2.5.3, PiVErt Desktop affiche le numéro d’une nouvelle version Windows à côté de **Mises à jour**. Dans le menu réduit, un point signale sa disponibilité. Clique sur l’entrée pour ouvrir la mise à jour.

Déjà installé ? Dans **Administration → Mises à jour**, clique sur **Vérifier les mises à jour** puis **Mettre à jour et relancer PiVErt**. Depuis la 2.5.0 ou une version antérieure, lance encore une fois le nouveau MSI et laisse cochée l’option **Fermer l’ancienne version et ouvrir PiVErt** au dernier écran. [Le guide d’installation](docs/distribution.md#pivert-desktop) explique où se trouvent tes projets, tes profils et ton coffre.

1. Télécharge [le MSI pour Windows](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.msi), installe-le et ouvre **Démarrer → PiVErt**. Tu peux aussi lancer [l’exécutable portable](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.exe). Voir les [autres plateformes](docs/distribution.md).
2. Dans **Vue d’ensemble**, choisis **Connexion SSH**. Vérifie l’empreinte du nœud et utilise une clé d’administration de ton agent ou du coffre. Garde **Mémoriser ce profil et reconnecter le nœud au démarrage** et clique sur **Connecter le nœud**. PiVErt relira automatiquement le nœud à la prochaine ouverture.
3. Dans **Instances**, clique sur **Gérer** ou directement sur l’icône de clé. Tu peux aussi ouvrir la fiche depuis la carte ou la recherche. Pour une modification, vérifie le plan puis clique sur **Appliquer**. Ouvre **Activité** pour suivre ses étapes et son résultat. Les commandes utilisent les droits de ton compte. Le bouton **Proxmox VE** ouvre l’interface complète du nœud ou de l’instance dans une fenêtre Desktop distincte.
4. Dans [**Catalogue → Déployer une application**](docs/distribution.md#déployer-une-application-et-ses-accès), choisis ton image, nomme le CT et sélectionne sa zone. Ajoute les réseaux, CT, VM ou IPv4 autorisés sous **Qui peut y accéder ?** Clique sur **Vérifier le déploiement** puis **Appliquer**. PiVErt affiche l’avancement, l’adresse et les règles appliquées.
5. Pour les accès entre réseaux, connecte OPNsense directement dans le catalogue ou réutilise le profil chiffré de [Règles OPNsense](docs/distribution.md#règles-opnsense). Vérifie les changements de filtrage en attente avant de lancer un déploiement routé. Retrouve ensuite l’application, ses journaux et ses images dans [CT et Docker](docs/distribution.md#ct-et-docker).

**Enregistrer** sur la carte crée un projet. **Actualiser par SSH** relit le nœud et conserve les zones et affectations compatibles. Une carte restaurée ne déclenche aucune connexion. Pour y retrouver les commandes, reconnecte le profil du nœud. Avec **Start.cmd**, utilise le lien privé du lanceur. Le serveur personnel écoute en local, par défaut sur `127.0.0.1:4310` pour Start.cmd et `127.0.0.1:4312` pour Desktop.

[Journal des versions](CHANGELOG.md) · [Feuille de route](ROADMAP.md) · [CLI et API](docs/integrations.md) · [Licence AGPL-3.0-only](#licence)

## Cartographier ton parc

| Ce que tu veux faire | Par où commencer |
| --- | --- |
| Examiner un hôte | [Importe un relevé JSON](#explorer-ton-propre-hôte) dans le fichier autonome ou configure une [collecte SSH locale](#inventaire-ssh-facultatif). |
| Préparer un changement réseau | Dans **Exploration**, déplace une interface sur le schéma pour [comparer le VLAN observé au VLAN souhaité](#interpréter-la-carte). |
| Suivre plusieurs sites | [Organise les projets par client et par site](docs/parc.md), planifie les relevés et configure les notifications. |
| Documenter une intervention | [Exporte les cartes et les inventaires](docs/parc.md#dossier-technique) en HTML, Excel, CSV ou Draw.io. |
| Partager les projets | [Héberge PiVErt en équipe](docs/serveur.md) et attribue les accès par client ou par projet. |

Les cartes s’appuient sur les bridges et VLAN observés. Confirme les liaisons physiques et les trunks sur tes équipements. Les [opérations via API en équipe](docs/operations.md) sont expérimentales et désactivées par défaut. Elles exigent une activation explicite, un administrateur en mode serveur, un profil autorisé et un jeton distinct.

![Dans la démo, cinq instances réparties sur deux hôtes utilisent le VLAN 20 sur vmbr0.](docs/interconnexions.png)

## Essayer hors ligne

**Pourquoi le conteneur `portail` n’apparaît-il plus sur le VLAN 20 ?** Retrouve la réponse dans le parc fictif de trois hôtes. La démo fonctionne sans compte PiVErt ni connexion à Proxmox.

1. Télécharge le [ZIP Windows](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.zip). La démo autonome se trouve dans `PiVErt/dist/PiVErt.html`. Si tu as déjà compilé les sources, utilise `dist/PiVErt.html`.
2. Décompresse l’archive et ouvre **PiVErt.html** dans ton navigateur. Dans une bibliothèque vide, choisis **Mon parc → Charger le parc fictif**.
3. Sur la ligne **Démo · Services web**, ouvre **Versions · 14**. Compare les révisions 13 et 14 et repère la ligne `CT 102 · portail · net0`.

<details>
<summary>Voir la réponse</summary>

L’interface `net0` du conteneur est passée du VLAN 20 au VLAN 10. Dans **Mon parc → Interconnexions**, sélectionne le VLAN 10 pour retrouver `portail` sur l’hôte `pve-brux-01`.

</details>

## English quick start

**Manage a Proxmox VE node from your desktop.** Install the [latest Windows MSI](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.msi), open PiVErt and select **EN**. Connect over SSH with a saved admin profile. In **Catalog → Deploy an app**, choose the Docker image, CT name, network zone and allowed clients. Connect OPNsense for routed access. **Review deployment → Apply** creates a CT, installs Docker, configures Proxmox and OPNsense rules and checks the TCP port from the CT. Open **Instances → Manage** to edit resources and network settings, authorize a public key, control power, take a snapshot or clone a guest.

### Try it offline

1. Download the [Windows ZIP](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.zip) and find `PiVErt/dist/PiVErt.html` inside it. You can also [build from source](#fichier-autonome-et-lancement-depuis-les-sources) with Node.js 24 and pnpm 11.
2. Extract **PiVErt.html**, open it in your browser and select **EN**. In an empty library, go to **My fleet → Load sample fleet**. The demo runs offline with three sample hosts and fourteen days of history.
3. Open **Versions · 14** for **Demo · Web services**. Compare revisions 13 and 14 to see how the `net0` interface on container `portail` moved from VLAN 20 to VLAN 10. In **Interconnections**, select VLAN 10 to find it on `pve-brux-01`.

### Use your own inventory

The standalone file accepts JSON imports and stores projects in your browser. The self-hosted server keeps projects in SQLite and supports scheduled collection, notifications and [team access](docs/serveur.md).

Desktop uses WebView2 and the same saved projects, SSH profiles and vault as the portable build. In **OPNsense rules**, save the API credentials in the encrypted vault, even offline. Connect once to manage rules across pages. By default, the next launch reopens the vault with your Windows account and checks the last connected firewall and active SSH host. Lock the vault to turn off automatic unlock. Applying changes also reloads other pending firewall changes. With the MSI installed from 2.5.1 onwards, use **Updates → Check for updates → Update and restart PiVErt**. Earlier versions need one last manual MSI launch. The portable executable is replaced manually.

Read and open an inventory with a saved SSH admin profile, then select **CTs and Docker → Detect Docker**. Start, reboot or shut down an LXC container, manage Docker containers and images, or validate and edit a detected Compose file. Saving creates a backup inside the CT. Select **Up** separately to apply changes. **Shell and consoles** opens an interactive SSH terminal inside PiVErt for nodes and CTs. On Windows, **Open in PiVErt** also supports Proxmox web consoles, including noVNC for VMs. These actions run with your actual account permissions.

If using **Start.cmd** from the ZIP, use the private link printed by the launcher. In **Overview**, select **SSH connection**, **Import report** or **My fleet**. **Detailed inventory over SSH** sends the bundled read-only script to Python 3 in an existing admin session. A key restricted to the resource list still returns a limited inventory. Save the map to reopen the latest revision in the same browser. Use the host selector to switch projects. **Open simulation** takes you to the separate deployment demo. The [installation guide](docs/distribution.md) also covers Linux, macOS and Docker.

Network maps show observed bridges and VLANs. Verify physical links and trunk settings separately. The simulator makes no changes to Proxmox. [Team operations through the Proxmox API](docs/operations.md) are experimental, disabled by default and require an authenticated administrator, a separate token and explicit confirmation.

## Fichier autonome et lancement depuis les sources

Si tu disposes du fichier compilé `dist/PiVErt.html`, ouvre-le directement dans un navigateur récent. Il embarque l’interface, les polices et les icônes. Cette version ne demande aucun serveur et n’accède pas au réseau.

Pour construire le projet à partir des sources, utilise Node.js 24 et pnpm 11. Les commandes suivantes s’exécutent à la racine du projet.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
pnpm start
```

Ouvre le lien privé affiché par `pnpm start`. Le serveur personnel écoute sur `127.0.0.1`. À l’ouverture, il donne au navigateur un cookie de session HttpOnly pour l’API locale. Ce cookie cesse de fonctionner au redémarrage du serveur. L’utilisation des clés SSH requiert en plus l’onglet du lien privé, y compris pour `host.local.json`. La variable `PVE_MANAGER_PORT` permet de changer le port. Réserve ce mode à un poste de confiance. Pour accueillir plusieurs utilisateurs, configure le [mode serveur avec authentification](docs/serveur.md) derrière un proxy HTTPS.

Le thème sombre et le français sont activés au premier démarrage. Le navigateur mémorise le thème, la langue et le dernier modèle choisi pour cette adresse locale.

## Pili, l’assistante de PiVErt

![Pili dans le panneau de discussion de PiVErt](docs/assistant.png)

1. Dans l’onglet du lanceur, clique sur **Pili** (icône avec les étincelles). Le fichier autonome et le serveur de développement Vite ne fournissent aucune connexion ChatGPT.
2. Sur un poste personnel, laisse cochée l’option **Garder ma connexion et mes discussions sur ce poste** pour retrouver Pili au prochain lancement. Décoche-la sur un poste partagé. Choisis **Continuer avec ChatGPT**. Sur PiVErt Desktop, laisse la fenêtre ouverte et termine l’identification dans ton navigateur Windows. Autorise l’utilisation de ton forfait si ton compte est éligible puis reviens dans PiVErt. Si tu utilises Start.cmd, garde le même profil de navigateur pour les deux onglets. Un lien de connexion en attente expire après dix minutes, une annulation ou un redémarrage.
3. Choisis un modèle parmi [ceux proposés à ton compte](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference). Si ton dernier choix est absent, le gestionnaire propose un modèle mini ou nano quand il y en a un, sinon le premier de la liste. Les suggestions remplissent le champ sans envoyer de message.
4. Ouvre **Voir les données**. Pour ton propre dessin ou un relevé importé, coche **Joindre la carte** si tu veux l’analyser. Le choix reste actif pour cette carte jusqu’à sa désactivation ou un changement de contexte. L’exemple et la simulation sont joints par défaut. Vérifie le JSON puis envoie ta question.
5. Si la réponse propose de déplacer des cartes réseau dans Exploration, examine la liste. **Simuler sur la carte** modifie le dessin local. **Annuler la simulation** restaure le dessin précédent tant qu’aucune autre modification n’est intervenue. Ces simulations restent locales.

Pili analyse le schéma visible dans Exploration ou les zones et accès fictifs dans les vues de simulation. La discussion suit l’hôte actif sur les pages de PiVErt, y compris Connexion SSH. Vérifie le nœud affiché avant d’autoriser une lecture. Les réponses peuvent comporter des erreurs. Un relevé sans les règles effectives ne suffit pas à vérifier l’isolation ou l’exposition d’un service. Dans Exploration, les suggestions de simulation doivent désigner des interfaces connues et des zones existantes. Les trunks, la VM OPNsense confirmée et les VM dont le rôle reste à préciser sont exclus des déplacements proposés.

### Vérifier les accès avant une demande

Ouvre **Accès et analyse** dans Pili. Vérifie le compte ChatGPT et le modèle, le coffre, le nœud SSH et la source OPNsense. Le panneau indique si le coffre se rouvrira avec ton compte Windows ou l’heure du prochain verrouillage. Tu peux aussi le déverrouiller ici. Le coffre s’ouvre pour un seul onglet à la fois. Avec un agent SSH et une session API active, il est facultatif. Pour un autre nœud, ouvre **Connexion SSH**, puis **Connecter et gérer**. Le relevé détaillé effectue jusqu’à quatre lectures en parallèle et conserve les contrôles de cohérence par invité. Pendant la lecture SSH, la barre animée indique que la demande est en cours et affiche le temps écoulé.

Pour vérifier le réseau avant tout partage, choisis la source OPNsense puis **Analyser les réseaux**. Ce relevé local actualise **Zones réseau**. Le panneau signale la date de lecture, les zones et les sources incomplètes. Autorise ensuite les lectures nécessaires à ta demande. La présence d’un profil ne garantit ni la connexion ni les droits de son compte.

### Demander ce qui tourne dans les CT

1. Connecte un profil SSH enregistré avec **Connecter et gérer**, puis ouvre **Pili**. L’accès doit permettre les lectures Proxmox et `pct exec` pour voir l’intérieur des CT en marche.
2. Pose ta question. La première fois, choisis directement dans la discussion **Autoriser et envoyer** pour permettre la lecture et la préparation de plans avec les noms, IP et MAC partagés avec OpenAI. Pour choisir les données, coche **Autoriser Pili à lire** et ajuste les options avant l’envoi. **Envoyer sans lecture** mémorise aussi ton choix. Sur la fiche d’un CT, **Limiter à ce CT** dans **Accès et analyse** exclut les autres invités.
3. La saisie se vide dès l’envoi. Déplie les opérations pour vérifier les résultats horodatés. **Contexte et question envoyés** montre la page, la sélection et les échanges repris. **Résultat filtré pour le modèle** montre les données de chaque lecture. Si tu arrêtes l’analyse avant tout bilan, ta question revient dans le champ pour modification.
4. Poursuis avec « Lesquels utilisent Docker ? » ou « Quels ports sont publiés ? ». Pili peut relire l’inventaire et les CT nécessaires. Une sélection ne limite les appels à ce seul CT que si tu as coché la restriction.

La fonction `list_guests` relève les VM et CT, leurs VMID, états et ressources. La fonction `inspect_ct` lit la configuration du CT, dont le réseau avec les adresses masquées par défaut, et relève le système, les services chargés par systemd ou signalés par OpenRC, les conteneurs Docker, leurs images, leurs ports et leurs projets Compose. L’identification des applications repose sur ces indices. Un service absent du relevé peut être installé. PiVErt signale les refus et les lectures partielles. Les CT arrêtés restent arrêtés et PiVErt interroge Docker uniquement si le moteur local est détecté en marche.

Depuis la fiche d’un CT, **Examiner les services du CT** affiche une lecture locale sans envoi à OpenAI. **Demander à Pili** ouvre la discussion sur cette sélection. Dans le panneau, **Examiner le CT** lance une nouvelle inspection avec les autorisations choisies. Les résultats détaillés sont consultables dans la fenêtre en cours. La mémoire enregistre le texte, les options de partage et, si un seul CT a été identifié, son VMID avec une empreinte locale pour contrôler son identité à la prochaine demande.

### Comprendre le réseau réel

Dans **Topologie**, les colonnes suivent l’ordre numérique des bridges puis des VLAN, avec le réseau sans tag en premier pour chaque bridge. Les invités sont classés par VMID puis par carte. Clique sur **Réorganiser** pour déplacer un en-tête ou un invité dans son réseau, par glisser-déposer ou avec les flèches. Le poste mémorise cet ordre pour le nœud. **Ordre automatique** rétablit le tri initial. L’affichage ne modifie aucun raccordement ni aucune cible d’Exploration.

Depuis **Zones réseau**, clique sur **Lire les réseaux**. Dans la fiche d’un CT ou d’une VM, **Lire le réseau** affiche les cartes, leur bridge, le VLAN, la MAC, le mode d’adressage, les adresses et passerelles disponibles et l’option de filtrage Proxmox. Ces deux lectures restent locales. Les affectations du dessin conservent leur propre section.

Le dernier relevé réseau de l’onglet alimente **Zones réseau**, les lignes et le filtre d’**Instances** et les fiches. Sa date et son périmètre sont indiqués. Une lecture ciblée remplace le relevé du nœud et seules les cartes de l’invité lu sont actualisées. Les autres instances gardent les informations de l’inventaire SSH. Pour revoir l’ensemble, clique sur **Lire les réseaux**. Le changement de source OPNsense et le renouvellement du relevé SSH effacent la lecture réseau précédente. Pili effectue ses propres lectures selon les autorisations de la question.

La liste des membres et la couverture des routes sont distinctes. Les routes par défaut IPv4 et IPv6 sont consultées uniquement lors de l’inspection réseau d’un CT en marche. Une passerelle configurée peut différer de la passerelle utilisée. Une lecture impossible ou non effectuée laisse la réponse inconnue. Une route directe peut exister sans passerelle. Les adresses de l’invité et celles de Proxmox restent séparées en cas de désaccord. Si la configuration change pendant la lecture, PiVErt écarte les observations concernées et invite à vérifier le relevé.

Par défaut, PiVErt consulte la session OPNsense du même onglet ou l’unique profil disponible dans le coffre déverrouillé. S’il existe plusieurs profils, choisis celui du nœud. **Ne pas interroger** limite la lecture à Proxmox et aux invités. Une MAC et des tags compatibles permettent de rattacher une interface de la VM OPNsense au bridge et au VLAN. Une association ambiguë reste signalée. Les adresses de l’interface OPNsense et les passerelles des invités apparaissent séparément.

Dans **Voir les données**, autorise Pili à lire le nœud. Les noms et les adresses ont deux options distinctes. Coche **Partager les adresses IP et MAC avec OpenAI** pour obtenir les valeurs exactes, y compris les préfixes et les passerelles. Le choix reste lié à la session ChatGPT, au nœud et au profil SSH, y compris après fermeture de Pili ou changement de discussion. Pour le retirer, ouvre **Accès et analyse**, décoche **Autoriser Pili à lire** et valide avec **Terminé**. Un nouveau droit permet de poursuivre une conversation compatible. Retirer un droit exclut les échanges qui le nécessitaient. Le mode CT seul et chaque choix de source OPNsense restent séparés. Le texte des questions et des réponses peut contenir des adresses. Vérifie le contexte et les résultats filtrés dans le fil. Les profils, identifiants de connexion et sorties brutes restent locaux.

| Demande | Lecture |
| --- | --- |
| « Quels sont mes VLAN et quels bridges sont inutilisés ? » | `list_networks` distingue les VLAN identifiés, les tags autorisés sur les trunks, les zones sans invité et les configurations non lues. La VM OPNsense compte pour l’utilisation d’un bridge. |
| « Qui se trouve dans cette zone ? » | `inspect_network` et `list_network_members` indiquent les sources, les cartes et leurs VMID. La VM du routeur est distinguée des autres invités. |
| « Quelle est la passerelle de ce CT ? » | `get_guest_network` sépare les paramètres Proxmox et les adresses actives. Pour un CT en marche, PiVErt tente aussi de lire les routes par défaut IPv4 et IPv6 avec `pct exec`. Les adresses actives d’une VM dépendent de son agent invité. |
| « Que faudrait-il changer pour déplacer ce CT dans cette zone ? » | Pili peut comparer les deux lectures et préciser les valeurs à vérifier. Aucun déplacement, aucune attribution d’IP ni modification de règle. |

Un même bridge et VLAN peut porter plusieurs préfixes. Les préfixes sont calculés uniquement à partir des masques disponibles. Une carte en DHCP ne prouve pas la disponibilité du service. L’option de filtrage d’une carte ne prouve pas qu’un flux est autorisé ou bloqué. **Limiter à ce CT** exclut les autres invités, les lectures globales du réseau et la consultation d’OPNsense.

### Demander une opération qui n’a pas de bouton dans PiVErt

Avec le nœud SSH connecté, décris le résultat attendu dans Pili. Si tu as déjà accordé la lecture et la préparation de plans, tu peux envoyer ta demande directement. Pour accéder à toutes les données nécessaires, vérifie les noms et les adresses dans **Accès et analyse**. L’option **Limiter à ce CT** conserve les outils ciblés de cet invité et désactive les appels généraux.

1. Pili découvre les chemins, les méthodes et les options que le serveur publie via [pvesh](https://github.com/proxmox/pve-manager/blob/master/PVE/CLI/pvesh.pm). Elle peut lire l’état par GET et préparer des appels POST, PUT et DELETE sans qu’une fonction PiVErt ait été écrite pour chaque opération.
2. Vérifie les effets, les paramètres, la cible et les contrôles proposés dans le fil. Une opération à portée **datacenter** peut affecter des ressources partagées. **Appliquer** autorise une fois la séquence affichée. Tu peux aussi modifier la demande ou annuler.
3. PiVErt reconstruit le plan sur le serveur actif et contrôle que les méthodes et les valeurs examinées sont toujours valides. Il applique les requêtes une par une, suit les [tâches asynchrones Proxmox](https://github.com/proxmox/pve-manager/blob/master/PVE/API2/Tasks.pm) et effectue les relectures annoncées. Un contrôle de tâche seul indique si Proxmox a terminé la tâche avec succès.

Un plan peut créer un objet puis le configurer si son identifiant est connu et vérifiable dans la liste parente. L’aperçu indique alors **Après l’étape** avec le numéro de la création. PiVErt lit la configuration dès que la création est vérifiée et la compare à une nouvelle lecture avant la modification.

Un plan natif contient au maximum 64 appels de modification. Si une étape échoue ou reste incertaine, les suivantes sont arrêtées. **Les changements déjà réalisés restent en place.** Consulte le détail dans la conversation et le suivi par étape dans **Activité**. Les modifications génériques ne font pas l’objet d’une restauration automatique.

Les appels natifs utilisent les droits du profil SSH et visent le nœud actif ou les ressources partagées de son datacenter. Le terminal, les scripts libres, les consoles, la transmission de secrets et les transferts de fichiers sont exclus de ce canal. Le modèle reçoit des résultats filtrés. Les valeurs textuelles des lectures natives et les noms des sous-ressources nécessitent le partage des noms et des adresses. L’application ne publie au modèle aucun moyen d’approuver sa propre demande.

La découverte des sous-ressources Proxmox est paginée. Les méthodes annoncées pour chaque chemin donnent un premier repère. Pili vérifie ensuite les options de l’installation avant de préparer une écriture.

### Affecter une interface et utiliser l’API OPNsense

Dans **Accès et analyse**, sélectionne la source OPNsense et vérifie que le coffre est ouvert. Dans **Voir les données**, autorise la lecture du nœud, le partage des noms et des adresses et, pour agir, la préparation de plans. Les outils REST généraux restent indisponibles dans le périmètre d’un seul CT.

Demande par exemple « Affiche les ports libres de mon routeur » puis « Affecte le port correspondant à cette adresse MAC à Atelier ». Pili compare les affectations avec les ports proposés par le routeur. Vérifie le port, le nom, l’activation et l’adressage dans le plan avant de cliquer sur **Appliquer**.

- Les premières versions 26.7 de l’API permettent l’affectation seule. Les [réglages ajoutés en 26.7.6](https://docs.opnsense.org/releases/CE_26.7.html) permettent aussi l’activation et une IPv4 statique ou DHCP. PiVErt lit le modèle réel pour choisir le parcours. La nouvelle interface est protégée contre la suppression.
- Sur le modèle complet, PiVErt contrôle les changements en attente avant d’appliquer les réglages. Il relit ensuite l’identifiant attribué, le port et les champs enregistrés. Cette vérification porte sur la configuration. Un bail DHCP et la connectivité restent à vérifier séparément.
- Le [catalogue embarqué](server/opnsense-routes.txt) couvre le cœur et les extensions documentés. Une route publiée peut manquer sur la version installée ou être interdite au compte. Pili peut lire les routes de consultation et proposer des POST avec un contrôle GET indépendant. Les signatures seules, notamment les exports sensibles, les transferts de fichiers et certaines commandes sans contrôle disponible, restent consultables sans exécution.
- Un accord vaut pour le plan affiché. Si la réponse se perd après une écriture, PiVErt s’arrête et indique le résultat partiel. Relis les affectations avant de reprendre. Les appels REST généraux ne sont pas annulés automatiquement.

### Faire exécuter des commandes SSH par Pili

Quand l’API ne suffit pas, Pili peut proposer directement un **plan SSH**. Tu peux aussi lui demander explicitement de passer par SSH. Il faut un inventaire actif et l’autorisation de préparer des plans pour le nœud entier. Le mode **Limiter à ce CT** et la lecture seule excluent cette possibilité.

1. Lis le compte et le serveur affichés, puis les effets, les commandes et les contrôles de chaque étape. Tous les blocs, contrôles compris, s’exécutent avec les droits du compte indiqué. Avec un compte root, ils peuvent modifier l’ensemble du serveur. Vérifie aussi les destinations et les données qu’une commande pourrait envoyer.
2. Clique sur **Appliquer** pour autoriser une seule fois la séquence affichée. Tu peux aussi annuler ou modifier la demande. Une autorisation de lecture mémorisée ou un message dans la discussion ne déclenche aucune commande proposée.
3. PiVErt vérifie à nouveau le profil, la clé du serveur et le nom du nœud par SSH. Il exécute la commande puis son contrôle dans deux processus Bash distincts, sans terminal interactif, avec les options `-e` et `-o pipefail`. Les deux doivent se terminer avec le code zéro. Si une valeur est attendue, PiVErt compare toute la sortie standard du contrôle en ignorant un seul saut de ligne final.

Au premier échec ou résultat incertain, les étapes restantes sont ignorées. Les changements effectués restent en place. Une interruption de la connexion ne garantit pas l’arrêt de la commande distante. Consulte **Activité** avant toute reprise.

### Comment Pili utilise les résultats SSH

Avec **Partager les sorties SSH filtrées avec Pili**, le plan indique avant ton clic que PiVErt enverra à OpenAI des extraits de la sortie standard et des erreurs de chaque commande et de son contrôle. Cette option est activée par défaut pour les plans SSH. Tu peux la retirer dans **Accès et analyse**. PiVErt mémorise ce choix pour le profil. Si tu la retires, Pili reçoit uniquement les états et les codes de retour.

Après l’exécution, Pili rapproche ces extraits de ta demande. Si le résultat indique qu’il faut intervenir à nouveau, elle peut proposer un plan adapté dans la même discussion. **Chaque nouveau plan exige un nouveau clic sur Appliquer.** Annuler arrête la suite et laisse en place les modifications déjà effectuées.

**Commandes et sorties locales** montre les extraits avant filtrage. **Résultat filtré pour le modèle** montre les données préparées pour Pili. Pour les longues sorties, PiVErt transmet d’abord le début et la fin, environ 4 Kio par flux et au maximum 32 Kio de texte pour le premier envoi du plan. Les dernières étapes et les erreurs sont prioritaires.

Tu peux poser une autre question sur une commande précédente dans la même discussion. Pili consulte les **Résultats SSH précédents** et peut rechercher du texte ou lire la sortie filtrée par pages. Elle reçoit les passages utiles via OpenAI. La relecture ne relance aucune commande et ne demande aucun clic. Déplie **Relecture de la sortie SSH** pour voir chaque passage récupéré. Les résultats sont datés et décrivent l’état au moment de la commande.

Avec **Garder ma connexion**, PiVErt chiffre sur ce poste les sorties filtrées des commandes et des contrôles. Après un redémarrage, reconnecte le même profil SSH et reprends la discussion avec la même session ChatGPT. Le mode temporaire garde les sorties en mémoire jusqu’à la fin de la session. Cette fonction couvre les résultats obtenus à partir de la version 2.5.20. La collecte s’arrête au-delà de 8 Mio par commande ou contrôle, sortie et erreurs cumulées. PiVErt signale alors un résultat incomplet.

**Nouvelle discussion** conserve les sorties dans le fil précédent. Décocher **Joindre les échanges compatibles** empêche leur relecture pour cette demande. Retirer le partage des sorties les supprime dans toutes les discussions du profil. Restreindre les noms ou les adresses supprime les sorties qui dépassent les nouveaux droits. Les réponses déjà enregistrées peuvent contenir des extraits. Effacer une discussion, effacer son contexte ou se déconnecter supprime aussi les sorties correspondantes.

Le filtre masque les motifs de secrets reconnus et tient compte des choix de partage des noms et des adresses. Il peut manquer des données sensibles dans du texte libre. Vérifie les commandes avant de les approuver et désactive le partage si elles risquent d’afficher des informations confidentielles. Le journal **Activité** conserve les états et les codes de retour sans les scripts ni les sorties. La réponse de Pili peut reprendre des éléments de diagnostic dans la mémoire de la discussion.

### Configurer plusieurs ressources avec Pili

Avec la lecture et les plans autorisés, indique le résultat souhaité. Pili peut réunir dans un même plan les réglages de plusieurs CT et VM et ceux du nœud. PiVErt affiche chaque cible, le champ et les valeurs avant et après. **Appliquer** autorise une seule exécution de ce plan. Tu peux aussi revoir la demande ou annuler dans le fil.

Pili consulte les ressources avec `inspect_proxmox`. PiVErt interroge [les options de la version de Proxmox installée](https://github.com/proxmox/pve-manager/blob/master/PVE/CLI/pvesh.pm) et filtre les champs partageables. `prepare_proxmox` regroupe jusqu’à 256 changements sur 64 ressources. Le périmètre couvre les paramètres de configuration du nœud et des invités, les options du pare-feu, le DNS et le fuseau horaire. Une modification sur une carte existante conserve les autres propriétés. Le bridge de destination doit être actif. Les mots de passe, les scripts, les chemins de stockage et les commandes libres sont exclus.

PiVErt relit la configuration avant chaque écriture et contrôle les valeurs enregistrées et actives après application. En cas d’échec, il tente de rétablir les modifications vérifiées dans l’ordre inverse, à condition que l’état n’ait pas changé entre-temps. **Activité** détaille les résultats par ressource. La relecture d’une configuration ne prouve ni le passage du trafic ni le fonctionnement d’une application dans une VM.

### Administrer un CT avec Pili

Avec le profil SSH actif et la lecture autorisée, **Préparer des plans CT, VM, nœud, réseau et pare-feu à ma demande** est coché par défaut. Décoche cette option pour conserver uniquement les outils de lecture. Pili peut préparer une mise à jour des paquets, un démarrage, un arrêt propre, un redémarrage, une modification de RAM, de cœurs, de swap ou de démarrage automatique, un snapshot ou un clone complet.

1. Demande « Passe Paperless à 4 Go de RAM ». PiVErt recherche le CT par VMID, nom ou sélection et relit sa configuration. Précise le VMID si plusieurs machines correspondent. Pour un clone, indique le nouveau nom et le VMID de destination. Sans nom de snapshot, PiVErt propose un nom horodaté.
2. Vérifie le nœud, le CT, les valeurs avant et après, les conséquences et les étapes dans la carte de la conversation. Pour 4 Go, la valeur proposée est de 4096 Mio. **Annuler** abandonne le plan. Tu disposes de deux minutes pour cliquer sur **Appliquer**. Un accord reçu à temps reste valable pendant les contrôles de cette opération et ne sert qu’une fois. Le modèle ne reçoit jamais le jeton du plan. Fermer le panneau avant approbation invalide la proposition.
3. PiVErt contrôle à nouveau le plan et la configuration. Si la cible ou la configuration a changé, demande un nouveau plan. Après exécution, PiVErt vérifie le résultat, actualise l’inventaire et le panneau **Activité**, puis Pili explique le résultat filtré. Un résultat non confirmé nécessite une vérification avant toute nouvelle tentative.
4. Poursuis avec « Et donne-lui aussi deux cœurs supplémentaires ». La reprise de l’échange conserve le VMID si le nœud, le nom du CT et le partage sont compatibles. PiVErt calcule la nouvelle limite à partir de la valeur relue. Un nouveau clic est nécessaire pour ce deuxième plan.

Si une demande nécessite plusieurs plans, Pili peut examiner le résultat vérifié puis proposer la suite dans le même échange. Par exemple, après un clone, elle peut relire l’inventaire et proposer de démarrer la copie si la demande le prévoit et si le partage couvre le nœud. Chaque plan attend son propre accord. Annuler la suite conserve les opérations déjà effectuées et leurs bilans.

Le résultat transmis contient le VMID, l’action, son état, l’heure et les seules valeurs utiles à la vérification ou un motif d’échec filtré. Le journal complet, l’empreinte de configuration et les clés restent sur le poste. Une interruption de la réponse après approbation n’annule pas une opération en cours. Consulte **Activité** avant de la relancer.

### Mettre à jour un CT

Demande « Mets à jour les paquets du CT 121 ». Sur un CT Debian ou Ubuntu en marche, PiVErt contrôle l’état de dpkg et affiche les versions prévues par la [simulation APT](https://manpages.debian.org/bookworm/apt/apt-get.8.en.html) avec les index existants. Après **Appliquer**, il actualise les index. Si la liste ou les versions ont changé, il faut demander un nouveau plan. Sinon il lance la mise à niveau sans suppression, puis relit les versions installées. Des services peuvent redémarrer. Prévois une sauvegarde. Ce plan ne redémarre pas le CT, ne met pas à jour les images Docker et ne restaure pas automatiquement les paquets.

### Préparer un changement WAN/LAN avec OPNsense

Dans **Accès et analyse**, choisis une source et clique sur **Vérifier l’API OPNsense**. Ce diagnostic local est en lecture seule. Il affiche les IPv4 statiques vérifiées, la passerelle WAN disponible et les éventuels blocages. Il ne teste pas les droits d’écriture. Si tu autorises ensuite les lectures du nœud, les noms et les adresses, Pili peut refaire le diagnostic avec les correspondances entre les cartes de la VM et les interfaces. Le résultat filtré peut inclure la version d’OPNsense, le chemin de l’appel et son statut HTTP.

Sur [OPNsense 26.7](https://github.com/opnsense/core/blob/26.7/src/opnsense/mvc/app/models/OPNsense/Interfaces/NetworkInterface.xml), les affectations identifient les périphériques. Les [réglages des interfaces ont été ajoutés dans la version 26.7.6](https://docs.opnsense.org/releases/CE_26.7.html). Si la vérification des changements en attente répond 404 ou 405 et que le format des affectations correspond à l’ancienne API, PiVErt rapproche les périphériques, la configuration et les IP actives de la vue d’ensemble. En mode de compatibilité, PiVErt n’écrit rien dans OPNsense. Le plan peut déplacer les cartes Proxmox et les CT uniquement si les adresses et la passerelle sont déjà conformes à la cible. Un refus 401 ou 403 interrompt la lecture concernée.

Une passerelle WAN absente de la liste de routage nécessite une vérification dans [Système → Passerelles](https://docs.opnsense.org/manual/gateways.html). PiVErt ne déduit pas la passerelle d’une adresse. Pour un WAN privé, vérifie aussi le [filtrage des réseaux privés](https://docs.opnsense.org/manual/interfaces.html). Une mise à jour logicielle seule ne règle pas ces deux points. Avant tout changement d’adresse, vérifie que ton accès de secours ne dépend pas du réseau que tu vas modifier.

1. Autorise la lecture du nœud entier, les noms et la préparation des plans. Pour créer un bridge privé, indique son nom, par exemple `vmbr5`. PiVErt relit les interfaces du nœud avant l’aperçu puis au clic sur **Appliquer**, même après un déplacement de CT. Si le réseau a changé entre les deux lectures, le plan s’arrête avant l’écriture. Pili et **Activité** indiquent la cause. Tu peux demander un nouveau plan sans actualiser l’inventaire à la main. Après validation, PiVErt [prépare la configuration dans Proxmox](https://github.com/proxmox/pve-manager/blob/master/PVE/API2/Network.pm) sans port physique ni IP. Contrôle les changements en attente dans Proxmox et active le bridge avant de l’utiliser.
2. Pour une migration, choisis aussi la source OPNsense et autorise les adresses IP et MAC. Il faut une VM en marche, des affectations IPv4 statiques accessibles via les API [Interfaces](https://docs.opnsense.org/development/api/core/interfaces.html) et [Routing](https://docs.opnsense.org/development/api/core/routing.html), une seule passerelle WAN IPv4 amont et deux bridges Linux actifs dont un LAN privé. Les cartes WAN et LAN doivent être identifiables par MAC, sans VLAN ni trunk. Une file de modifications d’interfaces en attente empêche la préparation.
3. Précise la VM, les bridges WAN et LAN, les deux adresses avec préfixes, la passerelle amont et les VMID des CT à raccorder. Chaque CT doit avoir une seule carte non taguée avec DHCP ou une IPv4 statique déjà compatible avec le LAN et sa passerelle. Vérifie les adresses libres, les plages et réservations DHCP, les règles, le NAT et les accès de gestion. Conserve une sauvegarde et un accès de secours indépendant. L’API doit rester joignable pendant les changements.
4. Relis le plan avant de confirmer. PiVErt contrôle à nouveau les configurations, applique les modifications d’OPNsense, raccorde les cartes de la VM, vérifie l’API et une nouvelle connexion SSH, puis déplace les CT et teste la passerelle des CT déplacés en marche. Les adresses de gestion Proxmox, les règles et le NAT restent inchangés. Vérifie séparément le port 8006, Internet et les services. En cas d’échec, PiVErt tente de restaurer les modifications en sens inverse. La perte d’un accès, une intervention concurrente ou l’arrêt de PiVErt peuvent empêcher la restauration. Consulte **Activité** avant de réessayer.

### Reprendre une discussion

Avec **Garder ma connexion et mes discussions sur ce poste**, rouvre le même projet ou reconnecte le même profil SSH. Dans Pili, ouvre **Mémoire locale** puis clique sur **Reprendre** à côté de la discussion voulue. Chaque ligne indique la première question, la date du dernier échange et le nombre d’échanges. Tu retrouves les messages et les bilans des opérations. Pili peut relire les sorties SSH filtrées de ce fil selon les accès actuels. La reprise ne relance aucune commande et ne réactive aucun bouton d’approbation.

**Nouvelle discussion** ouvre un fil vide. Le fil quitté reste disponible dans **Mémoire locale**, même après plusieurs changements de discussion. Les onglets d’une même session PiVErt affichent le même fil pour un contexte donné. Les détails d’inspection et la connexion SSH restent propres à l’onglet. La même session retrouve ses choix de partage pour le même profil SSH. L’exemple, la simulation et la discussion générale gardent chacun leurs discussions. Après la première connexion SSH, **Reprendre ma demande avant connexion** permet de relire une question générale avant de la renvoyer.

PiVErt conserve les échanges terminés. Les anciennes archives déjà regroupées avant la version 2.5.21 restent accessibles en un seul fil par contexte. La mise à jour conserve les sorties encore disponibles dans le fil actif de la version 2.5.20. Elle ne peut pas récupérer les données déjà effacées ou tronquées.

Dans **Voir les données**, tu peux désactiver la reprise. En conversation sans lecture directe, tu peux aussi autoriser la recherche dans les archives. La recherche locale utilise les mots de ta question et les échecs similaires dans l’activité que tu as choisi de joindre. Vérifie le passage retenu dans l’aperçu. La corbeille d’une discussion précédente supprime uniquement cette discussion et ses sorties. **Effacer ce contexte** supprime le fil et ses archives. **Tout effacer** vide la mémoire de cette session sans déconnecter le compte.

L’option **Joindre l’activité récente de PiVErt** inclut la page, l’état connu de la machine sélectionnée et jusqu’à huit opérations récentes avec leur résultat et leur heure. Elle est désactivée par défaut. Cet extrait provient du journal local du nœud connecté. Les opérations sont rattachées à des références comme `M1`. Les noms, adresses, valeurs modifiées, sorties du terminal, fichiers et clés sont exclus de ce résumé. Vérifie l’aperçu avant de le joindre à une question.

Le **mode éco** est actif à l’ouverture. Il compacte la carte lorsque cela raccourcit le JSON, reprend jusqu’à six échanges compatibles avec 1 500 caractères par réponse et demande une réponse courte. Il ne garantit aucun nombre de requêtes. [La limite sur cinq heures de ChatGPT Plus](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) est partagée entre les applications qui utilisent ton forfait. Les diagnostics locaux fonctionnent sans connexion ChatGPT.

Quand un envoi dépasse 512 Kio, PiVErt résume en priorité les anciennes lectures et raccourcit au besoin l’historique transmis. La discussion enregistrée reste intacte. Pendant cette demande, Pili peut rechercher un passage dans les résultats filtrés mis en mémoire, dans la limite de 16 Mio. Déplie **Relecture d’un résultat résumé** pour voir le passage transmis. Cette consultation locale ne rejoue aucune opération.

### Données et autorisations

- **Connexion**. Le flux [Sign in with ChatGPT pour applications locales](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) utilise OAuth, PKCE et OpenID Connect. La connexion et l’autorisation d’utiliser le forfait sont distinctes. En mode personnel, la session persistante utilise un cookie HttpOnly renouvelé pour 30 jours à chaque consultation de la session. PiVErt [renouvelle l’accès](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) si le compte l’autorise. En cas de refus définitif ou d’expiration, reconnecte-toi. Sans persistance, le fil et les jetons restent en mémoire pour huit heures au maximum, jusqu’à la déconnexion ou à l’arrêt du serveur.
- **Stockage**. En mode persistant, les jetons, les choix de partage et les échanges sont chiffrés avec AES-256-GCM dans `~/.pivert/assistant.sqlite` ou `PIVERT_DATA_DIR/assistant.sqlite`, hors des sauvegardes de projets. La clé aléatoire se trouve dans le cookie du profil PiVErt Desktop ou du navigateur. Les jetons OpenAI restent côté serveur. Utilise le même profil et, avec Start.cmd, le même port. Effacer le cookie rend la mémoire inaccessible. **Déconnexion** supprime la session et ses discussions. Le fichier `~/.pve-manager/chatgpt.json` conserve uniquement les métadonnées d’inscription. PiVErt n’importe ni la mémoire ni les discussions de ChatGPT.
- **Envoi**. La connexion ne transmet aucune donnée Proxmox. Chaque question envoyée utilise [l’API Responses](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) avec `store: false`. Selon les options choisies, Pili peut enchaîner des lectures et proposer des opérations Proxmox, des commandes SSH ou des modifications réseau. PiVErt présente le plan et attend ton clic avant d’exécuter les changements. OpenAI reçoit les consignes fixes du gestionnaire, le modèle, la question, le contexte choisi et jusqu’à dix échanges compatibles en mode détaillé (6 000 caractères maximum par réponse reprise). L’aperçu montre le contenu utilisateur de l’envoi initial. En lecture directe, si tu joins les échanges compatibles, Pili peut aussi demander des passages plus anciens de ce fil. OpenAI reçoit les passages consultés. Déplie **Échanges précédents** pour les voir. Les limites sont de 3 000 caractères pour la question et 60 000 pour la carte filtrée. Les messages sont traités par OpenAI même si le manager est hébergé en local.
- **Confidentialité**. La carte ne joint ni configuration brute, ni chemins ou clés SSH, ni champ IP ou VMID. Les repères M1, Z1 et B1 remplacent les noms des machines, zones et bridges. Les VLAN, types, indicateurs, relations et ports de simulation peuvent révéler la structure du réseau. Les noms des machines et zones sont facultatifs. Vérifie aussi ce que tu écris dans les messages, car le texte libre reste lisible. Les échanges incompatibles avec les options de partage restent exclus du contexte envoyé.
- **Contrôle**. Vérifie [l’utilisation de ton forfait](https://chatgpt.com/settings/usage) et les limites de l’application. **Déconnexion** arrête la session locale et tente de révoquer le jeton de renouvellement. Si la révocation échoue ou si le serveur est arrêté, gère l’accès dans les paramètres de ChatGPT. Les [conditions d’utilisation de Sign in with ChatGPT](https://openai.com/policies/sign-in-with-chatgpt-terms/) s’appliquent à l’intégration.

## Explorer ton propre hôte

Ouvre **Exploration**. Pour commencer ton dessin, choisis **Nouvelle carte → Partir de zéro** puis ajoute des zones. Pour partir de l’existant, importe directement un relevé. Chaque zone est repérée par son bridge et son tag VLAN éventuel. **Nouvelle carte → Reprendre l’exemple** charge une carte fictive.

![Carte d’exemple et identification de la VM OPNsense](docs/exploration.png)

### Obtenir un relevé ponctuel

Tu n’as pas besoin de créer un compte PiVErt, de transmettre une clé privée ni de configurer `host.local.json` pour cette étape. Choisis l’une de ces méthodes.

1. **Depuis ta session d’administration sur le nœud.** Ouvre **Importer un relevé → Dans le terminal Proxmox**, examine [le script Python](scripts/releve.py), copie-le dans ta session et colle le résultat JSON dans PiVErt. Tu peux aussi exécuter `python3 -I -B releve.py` si tu as copié le script sur le nœud. Cette méthode convient au fichier autonome.
2. **Depuis le poste d’administration.** Si tu disposes déjà d’un alias OpenSSH de confiance avec clé et empreinte vérifiée, remplace `mon-alias` par cet alias ou par `utilisateur@hote` et lance la commande ci-dessous depuis le projet avec Node.js 24.

```sh
node scripts/releve.mjs mon-alias
```

[Le programme local](scripts/releve.mjs) utilise la configuration OpenSSH du poste et l’authentification par clé. Il transmet le script à l’entrée standard de Python 3 sur l’hôte, affiche les commandes de lecture sur le terminal, puis enregistre `inventory-pve-*.json` dans le dossier courant. Glisse ce fichier dans **Importer un relevé**. Le délai maximal est de trois minutes.

**Droits et confidentialité.** Les deux méthodes nécessitent Python 3 et les droits d’exécution de [pvesh](https://github.com/proxmox/pve-docs/blob/master/pvesh.adoc), normalement root. C’est une opération ponctuelle de l’administrateur. Une clé autorisée à lancer un interpréteur Python privilégié permettrait d’exécuter du code arbitraire. Ne délègue pas ce droit à PiVErt. Pour une intégration permanente, limite la clé côté serveur à une commande fixe comme décrit plus bas. Les fonctions de collecte ont été testées avec des données fictives.

Le collecteur consulte `/cluster/resources` puis la configuration courante de chaque CT et VM hors modèles. Il filtre les données sur l’hôte avant transmission. Le résultat contient le nom du nœud, les noms et identifiants des invités, les cartes, les bridges, les tags, la présence de trunks et les indicateurs de filtrage et de privilèges. Il ne contient pas les configurations brutes. Vérifie les noms avant de partager un export et conserve les fichiers dans un emplacement privé. Les fichiers JSON de relevé et de comparaison sont exclus de Git.

### Stockages et pare-feu hôte

![Test de capacité pour un nouveau disque CT](docs/storage.png)

**Stockages** lit les [métriques en cache](https://github.com/proxmox/pve-manager/blob/master/PVE/API2Tools.pm) de `/cluster/resources`. La liste se limite aux stockages activés et visibles. Le collecteur évite les appels détaillés susceptibles [d’activer un stockage](https://github.com/proxmox/pve-storage/blob/master/src/PVE/Storage.pm) ou de [monter un partage NFS](https://github.com/proxmox/pve-storage/blob/master/src/PVE/Storage/NFSPlugin.pm). L’espace libre estimé est le total moins l’occupation de la dernière mesure. Une mesure absente reste inconnue. Vérifie les quotas, réservations, instantanés et pools partagés avant d’allouer de l’espace. La page teste le contenu `rootdir` pour un CT ou `images` pour une VM. Le relevé complet associe les disques Proxmox reconnus aux invités, sans chemins de volumes ni points de montage locaux.

**Pare-feu hôte** utilise les options de filtrage du centre de données et de l’hôte. Le collecteur résume [iptables-save et ip6tables-save](https://manpages.debian.org/trixie/iptables/iptables-save.8.en.html) et [nftables](https://manpages.debian.org/trixie/nftables/nft.8.en.html) directement sur le nœud. Les compteurs de règles couvrent toutes les tables visibles par outil. Les politiques affichées concernent les chaînes de filtrage d’entrée, de transit et de sortie. Les vues peuvent se recouper. Une politique ACCEPT peut suivre des règles de refus. Une commande indisponible affiche « Non lu ». Ce relevé ne teste aucun service et ne lit ni ne modifie les règles OPNsense. Le connecteur **Règles OPNsense** est indépendant.

Les règles brutes, adresses et commentaires du pare-feu restent sur le nœud. La carte proposée à ChatGPT exclut les données de stockage et les synthèses du pare-feu hôte, y compris depuis ces deux pages.

### Interpréter la carte

- **Affectations.** Confirme le rôle de la VM OPNsense. PiVErt traite chaque carte séparément. Les trunks et les configurations non lues restent à qualifier. On peut déplacer les cartes à la souris ou en ouvrant leur fiche.
- **Comparaison.** Déplacer une interface prépare une cible locale. Depuis un nœud connecté, **Vérifier et appliquer** ouvre la fiche réseau. Choisis **Utiliser la cible**, vérifie les valeurs puis confirme pour modifier Proxmox. Un écart signifie que le couple bridge et tag souhaité diffère du couple observé. Sans dessin préalable, les zones sont initialisées à partir du relevé. La concordance initiale n’atteste aucune conformité de sécurité.
- **Points à vérifier.** Les constats portent sur les [CT privilégiés](https://github.com/proxmox/pve-docs/blob/master/pct.adoc) et les cartes que [le filtrage Proxmox](https://github.com/proxmox/pve-docs/blob/master/pve-firewall.adoc) ne couvre pas. Proxmox n’écrit la clé `unprivileged` que pour un CT non privilégié et ne filtre que les cartes marquées `firewall=1`. Dans une configuration lue, une clé absente désigne donc un CT privilégié ou une carte non filtrée. Une configuration non lue reste inconnue. L’analyse ne vérifie pas l’exposition Internet, les services, les règles globales, le réseau physique ni le contenu des invités.
- **Durée de vie.** Une carte non enregistrée disparaît au rechargement ou à son remplacement. **Enregistrer** conserve une version dans **Mon parc**. Les profils planifiés enregistrent chaque relevé réussi. L’export de comparaison est un compte rendu descriptif. L’import conserve les zones d’un dessin libre mais remplace une carte d’exemple ou un relevé précédent. Le JSON brut de `pvesh get /cluster/resources --output-format json` est aussi accepté pour un inventaire limité sans information de carte. Limites de 2 Mio et 3 000 invités.

## Essayer un déploiement simulé

![Vue d’ensemble de la simulation PiVErt](docs/apercu.png)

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

Avec cette option, le coffre reste ouvert pour la fenêtre privée et se rouvre au prochain lancement. **Verrouiller** retire la copie protégée et ferme le coffre commun. Sans l’option ou en cas d’échec de la protection Windows, la phrase reste nécessaire et le coffre se verrouille après 10 minutes d’inactivité. Conserve ta phrase en lieu sûr et prévois un accès de secours indépendant. Retire les anciennes clés publiques côté Proxmox lors d’une révocation.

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

**Relevé détaillé par SSH** envoie uniquement [le script fourni avec PiVErt](scripts/releve.py) à `/usr/bin/python3 -I -B - --live` sur le nœud. Le serveur lit ce script dans son installation. Le navigateur ne fournit jamais de code à exécuter. Cette option demande Python 3 et les droits de lecture nécessaires. Elle ajoute les configurations courantes des invités, les disques reconnus et une synthèse du filtrage. La lecture directe ajoute aussi les bridges du nœud, même inutilisés, et, pour les interfaces identifiées, les IPv4 configurées et les adresses actives IPv4 et IPv6 avec leurs préfixes connus. Pour une VM, la configuration dépend de cloud-init et l’adresse en service de l’agent QEMU et de la correspondance des adresses MAC. Une donnée inaccessible reste inconnue. Ce complément est exclu des projets et des exports de carte. La limite est de trois minutes et 2 Mio. Les configurations non lues et les trunks restent à vérifier.

Une clé restreinte à la liste des ressources peut uniquement donner cet inventaire limité, même si tu coches l’option détaillée. Garde cette restriction. Pour la cartographie, importe un relevé ponctuel ou utilise un profil HTTPS en lecture seule dans [Mon parc](docs/parc.md). Le connecteur accepte aussi un rapport PiVErt filtré si la commande fixe du nœud en fournit déjà un. Ne délègue jamais un interpréteur Python privilégié à une clé dédiée.

### Préparer un accès réservé à l’inventaire

- Utilise un compte de service et une clé OpenSSH dédiés. Dans **Autoriser une clé dédiée sur Proxmox**, PiVErt propose une ligne restreinte pour le fichier `authorized_keys` du compte saisi. Vérifie la commande et les permissions avant de l’ajouter. Une clé déjà autorisée sans restriction conserve ses autres droits.
- [pvesh](https://github.com/proxmox/pve-docs/blob/master/pvesh.adoc) nécessite des droits root. Restreins la clé côté serveur à la seule commande d’inventaire, sans terminal ni redirection. Si tu délègues avec sudo, l’autorisation doit être limitée au chemin exact et aux arguments ci-dessus. Évite de déléguer tout `pvesh` ou un shell.
- Exemple d’options [OpenSSH pour une clé dédiée](https://man.openbsd.org/sshd.8#AUTHORIZED_KEYS_FILE_FORMAT) avec cette délégation déjà en place, à adapter aux chemins du serveur. Aucun fichier de l’hôte n’est modifié par PiVErt.

```text
restrict,command="/usr/bin/sudo -n /usr/bin/pvesh get /cluster/resources --output-format json" ssh-ed25519 CLE_PUBLIQUE_DEDIEE
```

### Compatibilité avec la configuration par fichier

Le connecteur historique reste indépendant. Ouvre **Lire via le fichier** si tu as déjà configuré `host.local.json`.

- Copie [host.example.json](host.example.json) vers `host.local.json` à la racine et remplace les exemples. `host` est un nom DNS ou une IPv4. `port` et `opnsenseVmid` sont numériques. `identityFile` et `knownHostsFile` sont des chemins absolus sur le poste qui exécute Node.js. Le fichier est exclu de Git.
- Conserve les clés et les empreintes hors du dépôt. Vérifie l’empreinte de l’hôte par un canal de confiance avant de l’ajouter à `known_hosts`. Pour un port particulier, utilise l’entrée `[hôte]:port`.
- Le serveur utilise le client OpenSSH local, avec contrôle strict des empreintes et authentification par clé uniquement. Il ignore les alias du fichier SSH et refuse les invites interactives. Pour une clé protégée par phrase secrète, charge-la préalablement dans l’agent local accessible au processus. L’agent n’est pas transféré.
- Le navigateur ne fournit ni hôte, ni chemin, ni commande. Ce connecteur par fichier se limite à la lecture. Les requêtes d’inventaire sont limitées à une à la fois, à 15 secondes et à 2 Mio de sortie.

## Développement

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

## Contributeurs

- [@tomasgosselin](https://github.com/tomasgosselin), auteur et mainteneur du projet.
- **Codex**, assistant IA d’OpenAI, contribue au code, aux vérifications ciblées et à la documentation.

## Licence

PiVErt est distribué sous la [GNU Affero General Public License, version 3 uniquement](LICENSE) (`AGPL-3.0-only`). Le [code source de PiVErt](https://github.com/tomasgosselin/pivert) inclut les scripts de compilation du fichier HTML et de l’archive Windows.

PiVErt est un projet indépendant. Les dépendances, dont Inter, Lucide et Simple Icons, conservent leurs licences respectives. Les marques représentées appartiennent à leurs titulaires.
