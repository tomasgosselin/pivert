# Journal des versions de PiVErt

## 2.5.30

- **Suite d’une longue réponse.** Une réponse de Pili raccourcie au milieu d’un emoji ne fait plus refuser la question suivante. Les discussions déjà enregistrées peuvent reprendre sans manipulation.

## 2.5.29

- **Code PIN du coffre.** Sous Windows, définis un PIN de 6 à 12 chiffres dans **Connexion SSH** ou dans **Accès et analyse**. Il remplace la phrase pour rouvrir le coffre au lancement, après dix minutes sans activité ou après **Verrouiller**. Cinq erreurs de suite le suppriment et la phrase redevient nécessaire.
- **Coffre verrouillé pendant un plan.** Un plan de Pili reste en attente si le coffre se verrouille. Après **Appliquer**, PiVErt demande le PIN ou la phrase, puis applique ce plan sans nouveau clic.
- **Approuver à ma place.** Quand une commande SSH échoue avec un code de retour connu et que ses sorties sont partagées, Pili peut corriger et continuer sans nouveau clic. L’accord redevient manuel après trois plans en échec de suite, un refus de droits ou un résultat inconnu. **Reprendre la main** reste disponible à tout moment.
- **Délai de confirmation.** Un plan affiché dans la discussion reste valable trente minutes. La cible et la configuration sont toujours contrôlées après le clic. Les aperçus hors de la discussion gardent leur délai de deux minutes.
- **Contrôles de Pili.** Après un résultat partiel, Pili doit distinguer une commande en échec d’un contrôle trop strict, relire l’état et reprendre seulement les étapes manquantes.

## 2.5.28

- **Choix des outils.** Pili retrouve dans le fil les méthodes déjà vérifiées et les échecs. Elle privilégie les commandes SSH quand elles ont fonctionné sur le nœud. **SSH uniquement** retire les outils API de la demande.
- **Approuver à ma place.** Coche cette option avant **Appliquer** pour déléguer la suite de la demande. **Reprendre la main** rétablit les accords manuels. Les accords automatiques sont signalés dans la discussion et dans **Activité**. La délégation prend fin avec la demande ou dès qu’un plan échoue.
- **Bridge privé.** PiVErt omet le paramètre de ports pour un bridge vide. Si Proxmox refuse l’écriture, PiVErt relit le réseau avant de proposer une autre méthode. Un résultat incertain arrête la suite.
- Vérifications locales sur nœud, routeur et fournisseur de modèle simulés.

## 2.5.27

- **Affectation des interfaces OPNsense.** Pili lit les ports libres et les affectations existantes. Elle peut proposer l’ajout d’un port et retrouver son identifiant après confirmation. Sur les modèles qui exposent les réglages, elle peut aussi activer l’interface et configurer son IPv4 dans le même plan.
- **API OPNsense.** Pili consulte un catalogue embarqué de 2 477 routes du cœur et des extensions. Les lectures filtrées et les écritures vérifiables utilisent le profil sélectionné. Les commandes non prises en charge restent identifiables dans le catalogue. Chaque plan indique la cible, les paramètres et les contrôles.
- **API Proxmox.** La découverte affiche les méthodes des sous-ressources annoncées par le serveur. Pili peut parcourir les pages suivantes d’une longue liste.

## 2.5.26

- **Créer puis configurer.** Dans un plan API, PiVErt peut attendre la création vérifiée d’un objet pour lire sa configuration. Il la contrôle de nouveau avant de la modifier.
- **Plusieurs plans dans une demande.** Après un résultat vérifié, Pili peut relire l’état et proposer la suite dans la discussion. Chaque plan demande son propre clic. Annuler la suite conserve les résultats précédents.
- **Délai de confirmation.** Un clic reçu dans les deux minutes reste valable pendant les vérifications. Un changement de cible ou de configuration interrompt toujours l’opération.
- **Lectures volumineuses.** PiVErt résume les résultats les plus anciens et permet à Pili d’en relire des extraits filtrés pendant la demande.
- **Sorties SSH.** Les identifiants de disque, les chemins longs et certains diagnostics mentionnant un jeton restent lisibles. Les valeurs d’authentification reconnues restent masquées.

## 2.5.25

- **Tâches longues de Proxmox.** PiVErt attend la fin d’une sauvegarde, d’un clone ou d’une migration lancés par Pili, jusqu’à quatre heures. Le bilan signale les avertissements de la tâche.
- **Inventaire actualisé pendant un plan.** Le plan approuvé continue sur le même nœud, y compris sa restauration en cas d’échec. Se déconnecter, verrouiller le coffre ou changer de nœud arrête toujours la suite.
- **Bilan conservé.** Si l’explication de Pili échoue ou si tu fermes la fenêtre pendant l’exécution, le résultat reste dans la discussion. Pili le retrouve à la question suivante.
- **Pili corrige ses appels.** Si PiVErt refuse une demande mal formée de Pili, elle reçoit le motif et la corrige sans interrompre la discussion. L’appel refusé n’est jamais exécuté et reste visible dans l’échange.

## 2.5.24

- **Pili** est le nouveau nom de l’assistante de PiVErt. Tu la retrouves au même endroit, en français et en anglais. Tes discussions, tes autorisations et ton choix de modèle sont conservés.

## 2.5.23

- **Astra.** La saisie se vide dès l’envoi. La question reste dans la discussion et revient dans le champ si l’analyse est interrompue avant tout bilan.
- **Bridge privé.** PiVErt relit les interfaces à la préparation et avant l’écriture. Un changement d’ordre des interfaces ne bloque plus le plan. Si le réseau a changé, Astra et **Activité** précisent la cause du conflit.
- **Topologie.** Les bridges, VLAN, VMID et cartes suivent l’ordre numérique. Avec **Réorganiser**, déplace les réseaux et les invités d’un même réseau par glisser-déposer ou avec les flèches. L’ordre reste local au poste.

## 2.5.22

- **Connexions communes à toutes les pages.** Quitter Règles OPNsense conserve le pare-feu sélectionné. Astra, les vues réseau et le catalogue peuvent réutiliser cet accès.
- **Reprise automatique sous Windows.** Après une première connexion, PiVErt rouvre le coffre avec ton compte Windows, relit le dernier nœud SSH activé et vérifie le dernier pare-feu connecté. Aucun plan ni terminal n’est relancé.
- **Retirer un accès.** **Déconnecter SSH** et **Déconnecter** dans Règles OPNsense arrêtent la reprise du profil concerné. **Verrouiller** désactive la réouverture automatique du coffre commun. Les profils enregistrés restent disponibles.

## 2.5.21

- **Reprendre une discussion avec ses sorties SSH.** Une nouvelle discussion conserve les précédentes. Dans **Mémoire locale**, choisis **Reprendre** pour retrouver un fil, ses messages et ses bilans. Chaque fil garde ses propres sorties filtrées, y compris après fermeture si tu gardes ta connexion.
- **Retrouver un ancien échange.** En lecture directe, Astra peut rechercher les passages utiles du fil repris selon les autorisations actuelles. La limite de 24 échanges par contexte disparaît.
- **Effacer un seul fil.** La corbeille d’une discussion précédente supprime ses messages et ses résultats SSH. Les autres discussions restent disponibles.

## 2.5.20

- **Astra retrouve les résultats SSH de la discussion.** Pose une question sur une commande ou son contrôle, même plusieurs échanges plus tard. Astra consulte les passages utiles sans relancer la commande.
- **Reprise après fermeture.** Avec **Garder ma connexion**, PiVErt chiffre les sorties filtrées sur ce poste. Retrouve-les avec le même profil SSH et la même discussion. Une nouvelle discussion ou le retrait du partage efface les sorties correspondantes.

## 2.5.19

- **Astra retrouve les passages manquants.** Si l’aperçu d’une sortie SSH ne suffit pas, Astra peut rechercher du texte et lire les pages utiles pendant la demande. Elle utilise la copie filtrée de la commande ou de son contrôle, sans relancer la commande.
- **Relecture visible dans la discussion.** Déplie la relecture pour voir les passages transmis. Le réglage de partage existant s’applique. Toute nouvelle commande attend ton accord.

## 2.5.18

- **Astra analyse les résultats SSH.** Après ton clic, elle reçoit les extraits filtrés des sorties et des erreurs des commandes et des contrôles. Tu peux consulter les données transmises et retirer ce partage dans **Accès et analyse**.
- **Suite dans la discussion.** Si un résultat appelle une autre intervention, Astra peut adapter le plan dans le même échange. Tu vois chaque nouvelle commande et tu valides la suite séparément. Les résultats des étapes précédentes restent visibles.

## 2.5.17

- **Commandes SSH dans Astra.** Quand l’API ne suffit pas ou que tu demandes une intervention SSH, Astra peut proposer des commandes sur le nœud connecté. Le plan montre le compte, les commandes exactes, leurs effets et les contrôles. Un clic sur **Appliquer** autorise cette séquence une fois.
- **Vérification.** PiVErt vérifie le serveur par SSH, exécute les étapes dans l’ordre et s’arrête au premier échec ou résultat inattendu. Les sorties restent dans l’onglet local. Le journal conserve les états et les codes de retour.

## 2.5.16

- **Astra utilise l’API native de Proxmox.** Elle découvre les méthodes et leurs paramètres sur le serveur connecté, y compris pour des opérations sans fonction dédiée dans PiVErt.
- **Un accord par plan.** Les effets, les appels et les contrôles apparaissent ensemble dans la discussion. PiVErt vérifie les valeurs relues et suit les tâches asynchrones. Un échec arrête la suite du plan natif, sans annuler les étapes déjà réalisées.
- **Accès.** Un retrait du partage dans un autre onglet invalide aussi les demandes d’approbation encore ouvertes pour ce profil.
- **Demandes successives.** Tu peux rédiger la suite pendant l’actualisation qui suit une opération. PiVErt signale la lecture en cours et réactive l’envoi dès que le nouvel inventaire est prêt.

## 2.5.15

- **Astra et Proxmox.** Astra peut préparer plusieurs changements sur le nœud, les CT et les VM dans un seul plan. PiVErt présente les valeurs avant et après, attend ton accord, applique puis vérifie chaque ressource. En cas d’échec, le journal indique les modifications rétablies et celles qui restent à vérifier.
- **Choix de partage.** Le premier envoi propose les accès directement dans la discussion. PiVErt mémorise le choix pour le profil SSH et la session ChatGPT. Tu peux le modifier ou le retirer dans **Accès et analyse**.
- **Lecture SSH.** Une barre animée et le temps écoulé restent visibles pendant la collecte.

## 2.5.14

- **Compatibilité OPNsense 26.7.** Astra recoupe les affectations avec la vue d’ensemble lorsque le contrôle des changements en attente manque sur l’ancienne API. Les adresses du WAN et du LAN restent consultables même si la liste des passerelles est vide.
- **Diagnostic local.** Dans Accès et analyse, **Vérifier l’API OPNsense** distingue une fonction absente, un accès refusé, une configuration incohérente et une passerelle manquante. Les cartes optionnelles sans bridge sont identifiées séparément dans Astra.
- **Migration.** En compatibilité, les écritures OPNsense sont bloquées. Un plan Proxmox seul requiert des IPv4 et une passerelle déjà conformes. Les lectures ont été contrôlées avec les réponses d’un routeur 26.7 réel. Les modifications et restaurations ont été testées sur des équipements simulés.

## 2.5.13

- **Astra garde le fil.** Les pages et onglets d’une même session partagent la discussion du nœud actif. Les relances reprennent jusqu’à six échanges compatibles en mode éco et dix en mode détaillé. Les droits, les relevés détaillés et les validations restent propres à l’onglet.
- **Accès et analyse.** Le panneau réunit ChatGPT, le déverrouillage du coffre, SSH, la source OPNsense et les choix de partage. L’analyse réseau locale peut précéder l’envoi. PiVErt regroupe les demandes de modèles et parallélise les lectures de l’inventaire SSH.
- **Actions à approuver.** Astra peut préparer une mise à jour APT, un bridge privé à activer dans Proxmox ou une migration IPv4 coordonnée d’OPNsense et de CT compatibles. Les contrôles et les tentatives de restauration réseau figurent dans Activité. Les essais de cette version ont utilisé des hôtes et des API simulés.

## 2.5.12

- **Astra dans PiVErt.** Astra garde la même identité dans toutes les conversations. Elle connaît le rôle de SSH pour Proxmox et celui de l’API REST pour OPNsense. Elle distingue les fonctions intégrées, les outils autorisés et les observations obtenues.
- **Contexte de la demande.** Sans lecture, Astra sait si la vue propose un accès Proxmox. Avec lecture, elle connaît le périmètre, la sélection et l’état de la source OPNsense autorisée. Les profils et identifiants de connexion restent sur le poste. Le résumé d’activité facultatif couvre aussi les déplacements, les pare-feu et les résultats partiels.
- **De la question au résultat.** Les outils décrivent les lectures à croiser et les limites des résultats. L’inspection ciblée reste en lecture seule. Après une décision, Astra explique le résultat renvoyé par PiVErt sans disposer d’un nouvel outil d’action. L’approbation humaine reste obligatoire.

## 2.5.11

- **Déplacement entre zones existantes.** Dans Astra, la fiche d’un CT ou d’une VM et Zones réseau, examine le plan avant et après. Une seule approbation autorise le changement de carte, les adaptations de filtrage et les contrôles annoncés. Tu peux modifier la demande avant de l’appliquer.
- **Adressage.** Pour un CT, PiVErt adapte IPv4, IPv6 et les passerelles en conservant les autres cartes et options. Il distingue les candidats des réservations visibles dans Kea et Dnsmasq. La disponibilité reste à vérifier. Pour une VM, le changement de bridge et VLAN et les éventuels paramètres cloud-init nécessitent un contrôle dans le système invité.
- **Accès et restauration.** Le plan distingue les accès dédiés des règles collectives et historiques. Choisis la conservation, la politique de destination, une sélection d’exceptions ou le réseau seul. En cas d’échec, PiVErt tente une restauration ciblée après relecture. Activité indique les étapes réussies, restaurées et à vérifier.

## 2.5.10

- **Pare-feu par invité.** Dans la fiche d’un CT ou d’une VM et dans Astra, consulte les règles Proxmox et OPNsense, les politiques, les groupes, les alias et les ensembles d’adresses accessibles. La vue indique les limites de lecture et les correspondances possibles par carte. Aucun flux réseau n’est testé.
- **Un plan à approuver.** Astra peut regrouper la création, la modification, l’activation, la désactivation, le positionnement et la suppression de règles. PiVErt relit la configuration avant d’écrire, contrôle les résultats et tente une restauration ciblée en cas d’échec. Le panneau Activité indique le résultat de chaque étape.
- **Alias OPNsense.** Réutilise un alias hôte compatible ou prépare sa création, son remplacement de contenu ou sa suppression après contrôle des dépendances visibles. Les règles historiques restent en lecture seule lorsqu’elles sont exposées. Aucune migration automatique.

## 2.5.9

- **Fiabilité réseau.** PiVErt revérifie les cartes avant de réutiliser un relevé et écarte les données si la configuration change pendant la collecte.
- **Adresses LXC.** L’inventaire et les fiches lisent les adresses IPv4 et IPv6 multiples, conservent les préfixes connus et signalent les données partielles ou contradictoires.
- **Passerelles.** Les résultats séparent la configuration et les routes par défaut observées. Ils indiquent pour chaque famille IP si les routes ont été consultées.
- **OPNsense.** Les motifs d’incertitude restent visibles dans les fiches et les outils d’Astra, sans imposer de correspondance.
- **Zones réseau et Instances.** Les bridges, les cartes et le filtre des instances utilisent le dernier relevé réseau de l’onglet dans son périmètre. La simulation reste séparée.

## 2.5.8

- **Astra** peut examiner les zones, les VLAN, les bridges et les cartes des CT et VM. Elle peut comparer un CT à une zone de destination en lecture seule.
- **Zones réseau** et les fiches invités utilisent le même relevé que les outils réseau. Les adresses configurées, les observations, les préfixes calculés et les correspondances incertaines sont distingués.
- **Voir les données** permet d’autoriser séparément le partage des noms et celui des IP et MAC. Chaque résultat filtré est consultable dans le fil.

## 2.5.7

- **Astra** présente dans la conversation les plans CT de PiVErt pour l’alimentation, la RAM, les cœurs, le swap, le démarrage automatique, les snapshots et les clones complets.
- **Appliquer** valide une seule fois le plan affiché. PiVErt revérifie la configuration, inscrit l’opération dans **Activité** et actualise l’inventaire. Astra reçoit un résultat filtré, y compris si l’opération échoue ou reste non confirmée.
- Une relance peut reprendre le CT du dernier échange et demander un changement relatif, par exemple deux cœurs de plus. La base du calcul vient d’une nouvelle lecture.

## 2.5.6

- **Astra** peut lire les invités du nœud SSH actif et examiner la configuration, les services et les conteneurs Docker d’un CT avec les options de partage choisies.

## 2.5.5

- Le profil SSH ouvre par défaut les configurations, les bridges du nœud et les IPv4 disponibles. Le même onglet peut reprendre la connexion après un rechargement.
- Pour chaque modification, vérifie le plan puis clique sur **Appliquer**. Pendant une opération, les autres invités restent disponibles.
- **Activité** conserve les étapes, les résultats et les erreurs sur disque. L’inventaire se met à jour après une opération. Les résultats incertains demandent une vérification sur l’hôte.
- **Assistant** peut rouvrir la session ChatGPT et les échanges après un redémarrage. **Mémoire locale** permet de revoir, d’archiver ou d’effacer les échanges. Le rappel cherche une question ou un incident similaire dans le contexte actif.
- **CT et Docker → Assistant → Examiner le CT** prépare un résumé filtré des dernières opérations. Vérifie les éléments à partager avant d’envoyer ta question.
- L’arrêt, le démarrage et le redémarrage d’un CT se déroulent en arrière-plan depuis la fiche ou **CT et Docker**. La cloche **Opérations CT** conserve les résultats et signale aussi les états non confirmés.
- Reprise, rotation des jetons, confidentialité, concurrence et notifications testées avec des fournisseurs et des hôtes fictifs.
- Les plans, le journal **Activité** et l’inventaire complet ont été vérifiés sur des hôtes et des pare-feu fictifs. Les [scénarios de validation](docs/acceptation.md) décrivent les essais prévus sur une installation réelle.

## 2.5.4

- **Actualiser** se trouve à côté des commandes de démarrage et d’arrêt. Un raccourci apparaît aussi quand Proxmox n’a pas confirmé le résultat. Le résumé recharge l’état, le CPU, la mémoire, les interfaces et les disques de l’instance.
- Dans **Clé SSH**, PiVErt indique ce qui manque pour ajouter la clé. Il propose QEMU quand l’agent répond et qu’aucun profil OPNsense n’est disponible. Tu peux enregistrer l’accès API directement dans la fiche.
- **Tester la connexion SSH** vérifie que le compte et la clé choisis permettent de se connecter à l’adresse indiquée depuis ce PC. Le test fonctionne même si QEMU ou l’API du pare-feu sont indisponibles.

## 2.5.3

- **Mises à jour** affiche discrètement la nouvelle version Windows disponible. Dans le menu réduit, un point apparaît sur l’icône. Clique pour voir la version et choisir quand l’installer.
- **Instances → Gérer → Clé SSH** permet d’activer QEMU Guest Agent dans Proxmox et de vérifier sa réponse. PiVErt indique si l’activation attend le prochain démarrage complet. Il laisse la VM en marche.
- **OPNsense · API** permet d’installer et d’activer le service QEMU ou d’ajouter une clé publique au compte OPNsense sans dépendre de l’agent. PiVErt vérifie le profil du coffre à partir des adresses MAC de la VM. Voir le [guide](docs/distribution.md#ajouter-une-clé-ssh).

## 2.5.2

- **Assistant → Continuer avec ChatGPT** ouvre le navigateur Windows. PiVErt Desktop reconnaît le retour grâce à l’identifiant unique de la tentative, même si le navigateur n’a pas les cookies de la fenêtre PiVErt. La session reste dans PiVErt. Les liens annulés, expirés ou déjà utilisés sont refusés.

## 2.5.1

- **Mises à jour → Mettre à jour et relancer PiVErt** télécharge le MSI Windows, vérifie son empreinte, ferme la session, installe la version stable et rouvre PiVErt. Le téléchargement manuel reste disponible pour la version portable et le navigateur.
- Depuis une ancienne version, il faut encore lancer le MSI une fois. Au dernier écran, laisse cochée l’option **Fermer l’ancienne version et ouvrir PiVErt**. Les modifications non enregistrées restent soumises à la confirmation de fermeture.

## 2.5.0

- Cette mise à jour est destinée à Windows x64. Le MSI, l’exécutable portable et le ZIP sont disponibles depuis la même publication.
- **Déployer une application** est la première action du catalogue sur un nœud connecté. Choisis l’image Docker, le nom du CT, la zone et les sources autorisées. Le récapitulatif regroupe la création et les accès en une seule opération.
- PiVErt propose le VMID, le stockage et le modèle LXC, peut télécharger Debian, crée le CT non privilégié et installe Docker. Il repère les zones à partir des bridges, VLAN et interfaces de la VM OPNsense.
- Les sources peuvent être des CT, des VM, des adresses IPv4 ou des sous-réseaux. PiVErt configure et relit le pare-feu du CT, protège le port TCP avec nftables et applique les règles OPNsense nécessaires aux accès routés avant de démarrer l’application.
- L’écran suit chaque étape puis affiche l’adresse, le port testé depuis le CT et les règles appliquées. En cas d’échec, PiVErt conserve le CT, tente de retirer ses propres autorisations OPNsense et propose une reprise lorsque la cible est identifiable. Voir le [guide de déploiement](docs/distribution.md#déployer-une-application-et-ses-accès).

## 2.4.0

- **Vue d’ensemble → Connecter et gérer** réutilise un profil SSH enregistré. La liste des instances, la carte et la recherche ouvrent la même fiche d’administration pour les CT et les VM.
- Dans **Instances → Gérer**, démarre, éteins ou redémarre la machine. Modifie les ressources, le démarrage automatique, les interfaces et le VLAN. Crée un snapshot ou un clone complet. Depuis un écart sur le dessin, reprends la cible dans l’éditeur réseau avant de l’appliquer. **Proxmox VE** ouvre l’interface complète dans une fenêtre Desktop dédiée.
- **Clé SSH** accepte une clé publique de l’agent du poste, du coffre ou d’un fichier. PiVErt l’ajoute au compte Linux choisi dans un CT ou dans une VM équipée de QEMU Guest Agent. Les autorisations existantes sont conservées.
- **Catalogue** crée un CT depuis un modèle ou une VM depuis un ISO du nœud. Il peut aussi installer une application Docker dans un CT neuf ou existant et préparer les champs d’une règle OPNsense.
- **Règles OPNsense** enregistre par défaut les accès dans le coffre chiffré, avant le test de connexion. Il est possible de les sauvegarder hors ligne, de les renouveler et de les retrouver après redémarrage. L’activation ou désactivation d’une règle PiVErt et le rechargement du filtrage font l’objet d’une confirmation explicite.
- Les parcours d’administration ont été vérifiés avec des serveurs SSH, Proxmox, Docker et OPNsense de test. L’ajout de clé a aussi été testé sur un fichier temporaire. La validation sur un hyperviseur et un pare-feu physiques reste à faire.

## 2.3.0

- **Administration → Mises à jour** recherche la dernière version stable publiée sur GitHub. Une version candidate comme la 2.3.0-rc.4 peut passer à la 2.3.0 depuis ce menu. Le téléchargement donne la priorité au MSI s’il est disponible.
- Le programme d’installation MSI ajoute PiVErt au menu Démarrer du compte Windows courant. Les mises à jour et la désinstallation conservent le dossier de données.
- La génération de clés Ed25519 conserve désormais les 32 octets de la clé publique, y compris les zéros en tête. Le correctif est appliqué à ssh2 par pnpm pour les builds, le coffre et les tests. Les clés et les profils existants restent inchangés.
- PiVErt Desktop pour Windows x64 réutilise la bibliothèque, les profils et le coffre de la version portable. Une fenêtre WebView2 démarre et arrête le serveur personnel.
- En mode personnel, **CT et Docker** permet de démarrer, redémarrer et éteindre un CT. Dans un CT actif, on peut gérer les conteneurs, consulter les journaux, télécharger des images et piloter les projets Compose détectés. L’éditeur YAML valide le projet, vérifie la version et sauvegarde l’original dans le CT avant remplacement. L’application des changements est séparée.
- **Shell et consoles** propose un terminal SSH intégré pour le nœud et les CT. Desktop ouvre aussi les consoles officielles Proxmox, y compris noVNC, dans une fenêtre privée distincte. Le navigateur reste disponible. Les profils SSH enregistrés conservent le choix du relevé détaillé. L’aperçu indique quand actualiser la carte active.
- Les commandes de gestion et le terminal ont été testés sur un serveur SSH local simulant Proxmox et Docker. Le remplacement de fichier a été testé dans un répertoire temporaire. Aucune opération sur un hyperviseur réel.
- **Règles OPNsense** utilise une clé API distincte, temporaire ou enregistrée dans le coffre chiffré. Après vérification et confirmation, le connecteur crée et relit une règle entrante IPv4 TCP ou UDP désactivée. Son activation reste manuelle dans OPNsense. Le parcours et les refus ont été testés sur une API simulée.
- Le lancement de l’exécutable et la reprise de projets, de révisions et du coffre ont été contrôlés sous Windows avec des données de test. L’ouverture des consoles a été vérifiée au niveau des liens. Aucun changement de pare-feu réel pendant ces essais.
- La vue d’ensemble, les instances, la recherche et la topologie utilisent le relevé de l’hôte sélectionné. Le sélecteur ouvre aussi les inventaires enregistrés. La simulation se lance depuis une entrée dédiée. En mode personnel et hors ligne, le navigateur rouvre le dernier projet enregistré sans lancer de connexion SSH.
- La lecture SSH détaillée facultative collecte les interfaces, les bridges, les VLAN, les disques et une synthèse du filtrage. Une clé limitée aux ressources garde son périmètre. Le parcours a été testé avec un serveur SSH local et 16 instances fictives. La validation sur un nœud Proxmox réel reste à faire.
- En mode personnel, le lien privé du lanceur ouvre une session pour l’API locale. La lecture par `host.local.json` exige aussi ce lien. En équipe, un rappel invite à enregistrer la carte dans les dix dernières minutes de la session.
- Mon parc respecte l’annulation avant de copier une ancienne version, réinitialise un filtre client devenu invalide et conserve les actions en cours lors du rafraîchissement. Quand le pare-feu du datacenter est désactivé, le diagnostic regroupe les alertes par interface.
- Le nom s’écrit désormais **PiVErt**. Les majuscules reprennent les initiales de Proxmox VE. L’interface, la documentation et les nouvelles distributions adoptent cette graphie. Le dossier de données, les formats des projets et la commande `pivert` restent inchangés.
- En équipe, un profil en conflit avec le client enregistré suspend la synchronisation. Les données globales du cluster et de PBS restent réservées aux administrateurs, y compris dans les anciennes révisions. Les éditeurs préservent ces champs.
- Vérification de l’aperçu IA avant envoi, du périmètre des notifications et de la longueur des jetons configurés. Le mode IA locale désactive aussi la connexion ChatGPT dans l’interface.
- Migration automatique du schéma de la bibliothèque SQLite en version 3. Le serveur filtre les projets avant leur lecture et réutilise les mesures compatibles. Sauvegarder la bibliothèque avant la mise à jour et actualiser les navigateurs avec le serveur.
- Chargement progressif du parc et des outils, préparation à la demande des rapports, compression ZIP en arrière-plan sur la version serveur et compilation distincte du fichier HTML autonome.
- Conservation des affectations après une lecture partielle, copie complète des projets, actualisation après un test de restauration et exclusion des modèles SSH. Les débits incompatibles restent inconnus. Les cibles d’automatisation ambiguës sont omises.
- Inventaire SSH local avec sélection d’une identité de l’agent OpenSSH, génération ou import dans un coffre chiffré et clé à usage unique. Vérification stricte de l’empreinte Ed25519 du nœud. Le connecteur par fichier reste disponible.
- Un réglage refusé au démarrage est annoncé en une ligne avec son fichier et la règle concernée, sans citer le contenu du fichier. Un port occupé est signalé de la même façon. Le serveur se ferme proprement sur Ctrl+C et SIGTERM, y compris comme processus principal d’un conteneur. Une panne imprévue répond 500 sans arrêter le processus. Un onglet ouvert sur `localhost` est redirigé vers `127.0.0.1`.
- Modifier ou retirer une zone met aussi à jour la cible posée sur la VM confirmée comme OPNsense, qui bloquait ensuite tout enregistrement de la carte. Un simple renommage ne fige plus les cartes de la zone.
- Une fenêtre occupée reste affichée quand Échap est pressé. Une sélection de texte relâchée hors de la fenêtre ne la ferme plus. Une carte non enregistrée suit la révision créée depuis Mon parc par le plan d’adressage, un test de restauration ou la politique, au lieu d’être refusée comme version obsolète.
- Les CT privilégiés sont signalés. Proxmox n’écrit la clé `unprivileged` que pour un CT non privilégié, et son absence était lue comme un statut inconnu. Un relevé déjà importé garde ce statut inconnu jusqu’à sa prochaine actualisation.
- Une carte sans `firewall=1` est signalée comme non filtrée, ce qui correspond au comportement de Proxmox. Elle restait au statut inconnu. Les routeurs et les cartes créées hors de l’interface peuvent donc faire apparaître de nouveaux points à vérifier après actualisation.

## 2.3.0-rc.2

[Retrouver le commit de chaque version](docs/versions.md) · [Consulter la feuille de route](ROADMAP.md)

- Démo autonome de trois hôtes, deux clients et quatorze jours d’historique. Cartographie des segments communs jusqu’aux interfaces des invités.
- Mesures en direct à dix secondes, contrôles d’audit personnalisables, comparaison des capacités en unités lisibles et revue des droits globaux.
- Filtrage des anciennes révisions par client après transfert. Conservation réservée aux administrateurs et consultation des versions antérieures par les lecteurs.
- Vérification des modèles et images, de la capacité disponible et des bridges avant préparation d’une opération.
- Ajout des connexions directes LDAPS et OpenID Connect. Les tests utilisent des services simulés. Validation de terrain encore nécessaire.

## 2.3.0-rc.1

- [Distribution](docs/distribution.md) Linux, macOS et Windows. Recette LXC, vérification facultative des versions, démo autonome publiable, CI de signature de provenance, de publication GHCR et de création des releases. Aucun déploiement public au simple push de branche.

## 2.2.0-rc.1

- [Intégrations](docs/integrations.md), API de lecture avec périmètre explicite, CLI et sauvegarde. Extensions JSON, sources tierces filtrées, catalogue communautaire pour le simulateur et exports Ansible, Terraform, OpenTofu et DNS.

## 2.1.0-rc.1

- Analyse facultative de projets sélectionnés avec Ollama ou un fournisseur compatible. Aperçu des données, objectifs prédéfinis et mode IA limité à la boucle locale.

## 2.0.0-rc.1

- [Opérations Proxmox expérimentales](docs/operations.md) derrière un profil explicite et un second jeton. Prévisualisation vérifiée à nouveau après confirmation, tâches UPID, snapshots, clones et migrations à froid. Import local des services Compose.
- Validation sur réponses simulées. Les opérations réelles restent à qualifier sur un laboratoire.

## 1.9.0

- Gestion déclarative des sous-réseaux IPv4 et IPv6, plages DHCP, réservations, équipements et dépendances. Connecteurs OPNsense en lecture seule et export des adresses.

## 1.8.0

- [Mode serveur](docs/serveur.md) facultatif, comptes et groupes locaux, TOTP, permissions par client ou projet, journal et identité déléguée à un proxy. Dockerfile et Compose avec contrôle de construction dans la CI.

## 1.7.0

- État du cluster, quorum, haute disponibilité, comptes et ACL facultatifs, inventaire et alertes PBS, calendriers et journal des tests de restauration. API testées sur réponses simulées.

## 1.6.0

- Rapports filtrés, dossier technique ZIP, Excel, CSV, HTML, impression PDF et schémas multi-formats. Pièce jointe SMTP facultative pour les synthèses planifiées.

## 1.5.0

- Journal de supervision, prévisions et débits, seuils et rétablissements. Synthèses périodiques, SMTP et webhooks optionnels, export Prometheus et tableau de bord Grafana. Transports testés avec des doublures locales.

## 1.4.0

- Ajout de relevés à un projet, comparaison datée, audit et évolution des ressources. Migration des historiques SQLite existants vers le schéma 2.

## 1.3.0

- Collecteur REST Proxmox en lecture seule avec profils locaux, autorités privées, planification et filtrage des données. Tests sur API simulée.

## 1.2.0

- Recherche multi-hôtes, organisation du parc, synthèse des capacités et vue des segments communs. Les imports pvesh conservent les métriques disponibles.

## 1.1.0

- Bibliothèque de projets et versions dans SQLite ou IndexedDB. Sauvegarde automatique facultative, export d’une version et restauration sous une nouvelle identité.
- Contrôle des modifications concurrentes et rétention par projet. [Mode d’emploi](docs/parc.md).

## 1.0.0

- Centralisation de la version affichée et vérification de la compilation autonome.
- Tests Node, Python et navigateur dans GitHub Actions. Construction des archives Windows sur un environnement distinct.
- Guide de contribution, signalement privé et modèles de tickets.

## 0.4.0

- Publication initiale avec exploration, inventaire ponctuel, diagnostics, simulation et assistant facultatif.
