# PiVErt · Scénarios d’acceptation sur le lab

**Scénarios approuvés le 13 décembre 2026 pour le développement du socle.** Toute écriture sur le lab demande un accord distinct. Aucun essai réel n’a encore été effectué pour ce plan.

| Phase | Ce qui doit pouvoir être vérifié | Verdict du lab |
| --- | --- | --- |
| [1. Socle](#1-socle) | Une opération approuvée modifie le bon invité et reste vérifiable après redémarrage de PiVErt. | À tester |
| [2. Navigation](#2-navigation) | Toutes les entrées vers un invité ouvrent la même fiche. | À tester |
| [3. Assistant](#3-assistant) | La connexion ChatGPT appelle vraiment un outil. Seul **Appliquer** autorise une écriture. | À tester |
| [4. Réseau](#4-réseau) | Chaque carte rejoint la bonne zone et les informations manquantes restent visibles. | À tester |
| [5. Pare-feu](#5-pare-feu) | Les règles des deux pare-feu et les accès des clients correspondent aux changements demandés. | À tester |
| [6. Déplacement](#6-déplacement) | L’invité change de zone avec ses accès ou retrouve son état initial. | À tester |
| [7. Cycle de vie](#7-cycle-de-vie) | Chaque changement affecte uniquement les objets indiqués dans le plan. | À tester |
| [8. Gestion des zones](#8-gestion-des-zones) | Proxmox et OPNsense restent cohérents et l’accès d’administration reste récupérable. | À tester |

## Mode d’emploi

1. **Préparer le lab.** Selon le scénario, choisir un CT A, une VM B, deux zones isolées, un client autorisé et un client exclu. Noter l’état initial dans Proxmox VE ou OPNsense. Pour tester une règle, vérifier que les deux clients disposent d’un chemin réseau vers le service.
2. **Obtenir un accord explicite avant toute écriture** sur Proxmox, OPNsense ou les invités. Préciser les objets, les effets et la remise en état, y compris pour la préparation, les essais d’échec et le nettoyage. Nommer chaque suppression à autoriser. Réserver les pannes provoquées aux ressources isolées.
3. **Pour chaque opération qui modifie le lab**, vérifier le plan avec l’hôte, l’objet et son identifiant, les étapes, l’avant/après, les interruptions et le retour arrière possible. Annuler laisse l’état intact. **Appliquer** exécute ce plan une seule fois. PiVErt vérifie chaque étape. Après succès, erreur ou retour arrière, comparer **Activité** et la fiche actualisée automatiquement aux consoles concernées.
4. **À la fin de chaque phase, s’arrêter pour l’essai réel.** Remplir la [fiche de validation](#fiche-de-validation). Cocher un scénario après vérification sur le lab. Les tests sur des faux restent complémentaires. Signaler les données inconnues, les droits manquants et les essais bloqués. Attendre une validation explicite avant la phase suivante.

## 1. Socle

- [ ] **1.1 · Inventaire dès la connexion.** Ouvrir le profil SSH mémorisé sans option avancée. Comparer à Proxmox les invités, leur état, leurs ressources, disques, cartes et VLAN, puis les bridges du nœud, dont un sans invité. Comparer les IP configurées et les IP en service à celles du CT et de la VM. Avec une VM sans agent ou une lecture refusée, seules les données indisponibles sont signalées comme inconnues.
- [ ] **1.2 · Reconnexion.** Recharger la fenêtre. Le profil actif revient avec des données fraîches. Refaire l’essai coffre verrouillé, puis avec une identité indisponible. PiVErt demande le déverrouillage ou signale l’identité manquante sans changer de clé. Une empreinte d’hôte différente bloque la connexion. Un inventaire importé ou une clé à usage unique ne confère aucun accès persistant.
- [ ] **1.3 · Appliquer une seule fois.** Sur le CT A, préparer le passage de 1 024 à 1 536 Mio de RAM, puis annuler. Vérifier dans Proxmox que rien n’a changé. Refaire le plan et double-cliquer sur **Appliquer**. Vérifier une seule exécution. La fiche, la liste et l’historique affichent la valeur relue. Si un redémarrage est nécessaire, distinguer la valeur enregistrée de celle en service.
- [ ] **1.4 · Changement concurrent.** Préparer la même modification, puis changer un autre réglage du CT A depuis Proxmox avec accord. L’empreinte de configuration (`digest`) a changé. **Appliquer** refuse l’ancien plan, préserve la modification externe et actualise les valeurs. Un plan portant sur un autre hôte, un autre type d’invité ou un VMID réattribué est également refusé.
- [ ] **1.5 · Verrou par invité.** Pendant un clone complet du CT A, soumettre une autre écriture sur A depuis une seconde fenêtre connectée et modifier la VM B. La seconde écriture sur A ne part pas en parallèle. La modification de B progresse avant la fin du clonage. L’inventaire et **Activité** restent consultables. Vérifier la libération du verrou après succès et après échec confirmé.
- [ ] **1.6 · Historique et interruption.** Suivre une opération en cours, recharger la fenêtre et vérifier que la même opération reste visible. Après sa fin, redémarrer PiVErt. Retrouver dans le journal sur disque et dans **Activité** l’hôte, l’invité, les heures, les étapes et leur résultat. Lors d’un autre essai, interrompre la liaison du client avant confirmation. PiVErt relit l’état ou indique « non confirmé » sans répéter la commande. Comparer aux tâches Proxmox.
- [ ] **1.7 · Erreur exploitable.** Avec un compte de test aux droits limités, faire refuser une action. Vérifier que l’étape, la cause et l’objet concerné sont lisibles. Dans un essai contrôlé avec une valeur secrète fictive dans une sortie d’erreur, vérifier son absence dans la réponse, l’écran et le journal sur disque. Exclure clés privées, jetons, secrets du coffre et contenu brut de Compose.
- [ ] **1.8 · Actions existantes.** Pour chaque ligne du tableau, vérifier que les écritures suivent le même parcours de planification et de vérification, y compris les opérations CT en arrière-plan. Contrôler aussi dans le code et les tests que les opérations partagent le même mécanisme d’exécution, avec des entrées typées et validées côté serveur. Un paramètre invalide ou une demande sans plan approuvé ne déclenche aucune écriture.

| Famille | Essai sur les objets autorisés | Contrôle indépendant |
| --- | --- | --- |
| 1.8a · CT et VM | Démarrer, redémarrer et arrêter proprement. Régler les cœurs, la RAM et le démarrage automatique sur les deux invités, puis le swap du CT. | Tâches, état et options dans Proxmox. Le redémarrage a bien eu lieu. |
| 1.8b · Cartes | Ajouter une carte secondaire, modifier bridge, VLAN et filtrage. Régler IP et passerelle du CT. | Proxmox conserve les autres cartes et les options non modifiées, dont la MAC. Vérifier l’adresse dans le CT. |
| 1.8c · Snapshots et clones | Créer et lister un snapshot, puis faire un clone complet vers un VMID libre. | Le snapshot appartient au bon invité. Le clone et ses disques existent sous le nouvel identifiant. |
| 1.8d · Clés et agent | Ajouter deux fois la même clé publique de test, tester SSH, activer et vérifier l’agent QEMU. Vérifier les variantes OPNsense sur la VM identifiée par MAC, avec accord spécifique. | Une seule occurrence de la clé, anciennes clés conservées. Distinguer option activée, service démarré et réponse de l’agent. |
| 1.8e · Docker et Compose | Consulter l’état et les journaux, télécharger une image, démarrer, arrêter et redémarrer un conteneur. Valider, enregistrer puis appliquer un projet Compose, tester aussi le téléchargement, le redémarrage et l’arrêt. | Dans le CT, vérifier les images, le fichier, sa sauvegarde et l’état des services. L’enregistrement seul ne redéploie rien. Un fichier modifié entre-temps reste intact. |
| 1.8f · Applications | Créer un CT depuis un modèle et une VM depuis un ISO, installer une application sur un CT existant. | Vérifier VMID, stockage, cartes et démarrage choisis dans Proxmox, puis le service et le port dans le CT. |
| 1.8g · OPNsense | Créer une règle PiVErt TCP ou UDP désactivée. Préparer séparément son activation puis sa désactivation avec rechargement. | Vérifier les champs et l’état après chaque plan dans OPNsense. Aucune activation lors de la création. |

- [ ] **1.9 · Déploiement complet.** Déployer une application dans un CT neuf. Vérifier le service, le port, les règles Proxmox et OPNsense. Le client routé autorisé atteint l’application, le client exclu est refusé. Provoquer sur un second essai un échec au contrôle du service après publication. Vérifier que PiVErt conserve le CT, arrête le service et retire uniquement les autorisations de cette tentative. Tout échec de nettoyage est détaillé. La reprise sur le même CT ne crée aucun doublon.

## 2. Navigation

- [ ] **2.1 · Menu réel.** Se connecter et parcourir, dans l’ordre, **Vue d’ensemble**, **Instances**, **Réseau**, **Pare-feu**, **Applications**, **Activité**, **Réglages**. Retrouver la connexion, les clés, OPNsense et les mises à jour dans **Réglages**. **Activité** ouvre le suivi de la phase 1.
- [ ] **2.2 · Une fiche par invité.** Ouvrir le CT A depuis la liste, la recherche et un lien de l’hôte. Vérifier le même VMID et retrouver sur place ressources, réseau, snapshots, clés, console et outils CT/Docker. Répéter avec B et vérifier les commandes propres à la VM. Modifier un réglage autorisé depuis la fiche et comparer à Proxmox sans passer par une autre page.
- [ ] **2.3 · Labo.** Vérifier que simulation, Exploration, Mon parc et ses panneaux, ainsi que les opérations par jeton, restent derrière **Labo** dans leurs modes respectifs. Aucun second chemin d’écriture sous **Applications**. Déplacer une carte dans la simulation puis revenir sur l’hôte. La configuration Proxmox est intacte et l’ancien travail local reste accessible.
- [ ] **2.4 · Libellés et confirmation.** Vérifier que les termes « relevé », « observé » et « cible » ont disparu du mode réel. Dans Exploration, les textes sur la connexion aux invités et la lecture des règles décrivent les limites de cette vue sans généraliser à PiVErt. Tester une modification et une annulation au clavier. Un seul plan avec **Appliquer** suffit, sans boîte de confirmation du navigateur.

## 3. Assistant

- [ ] **3.1 · Tester d’abord la connexion ChatGPT de PiVErt.** Avec le compte et le modèle habituels, déclarer un outil de lecture d’essai sans donnée du lab. Vérifier un appel structuré, le retour d’une valeur produite localement, puis une réponse qui utilise cette valeur. Le flux de texte actuel de `server/openai.mjs` ne prouve pas cette capacité. **Si cet aller-retour échoue ou reste invérifiable, le signaler et s’arrêter avant de développer les outils.**
- [ ] **3.2 · Lire.** Demander « Quels invités tournent et combien de mémoire a le CT A ? » après un changement d’état connu. Comparer à Proxmox, puis demander les snapshots du CT A. Les lectures utilisent les données actuelles sans demander **Appliquer**. Vérifier le respect des options de partage et l’absence de secrets ou de sortie SSH brute dans les échanges.
- [ ] **3.3 · Proposer et appliquer.** Demander le même changement de RAM depuis la fiche et l’assistant. Comparer les paramètres, étapes et valeurs des deux plans. Annuler le premier. Un « oui » dans le chat ne modifie rien. Appliquer le second dans l’interface. Une seule opération apparaît dans **Activité**, avec la même valeur finale que Proxmox. Vérifier la correspondance des outils avec les opérations prises en charge en phase 1.
- [ ] **3.4 · Refus.** Demander une action ambiguë sur deux invités, puis essayer un plan périmé, annulé ou déjà utilisé. Vérifier qu’aucune écriture ne part. Une réponse interrompue ne vaut jamais confirmation. Une commande libre ou une action inconnue ne donne aucun accès direct au shell.
- [ ] **3.4 bis · Plan SSH sur serveur fictif.** Simuler une API indisponible après connexion. Vérifier le compte, la cible, la commande et son contrôle dans la discussion. Annuler puis demander un nouveau plan. Après un seul clic sur **Appliquer**, vérifier les codes de retour, l’arrêt sur valeur inattendue et l’absence de sorties brutes dans le journal et les échanges du modèle.
- [ ] **3.4 ter · Analyse et suite SSH.** Sur serveur fictif, faire remonter une cible renommée en fin d’erreur. Vérifier le masquage, le plan corrigé, les deux résultats dans la discussion et l’absence de seconde commande sans nouveau clic. Annuler la suite, puis retirer le partage des sorties et vérifier le choix après reconnexion.
- [ ] **3.4 quater · Sortie SSH longue.** Placer le nom aléatoire d’une cible uniquement au milieu d’un long journal fictif, près d’un mot de passe de test. Vérifier la recherche puis la lecture par pages, le masquage avant découpage et le passage visible dans **Relecture de la sortie SSH**. Contrôler que le serveur n’a reçu qu’une commande avant le deuxième accord. Retirer le partage pendant la recherche et vérifier que les références de lecture ne fonctionnent plus à la demande suivante.
- [ ] **3.5 · Réseau réel en lecture seule.** Depuis **Zones réseau → Lire les réseaux**, repérer un bridge, un VLAN, une interface OPNsense et un CT. Dans sa fiche, comparer **Lire le réseau** aux données du nœud et de l’invité. Dans Astra, demander la même lecture avec le partage des adresses désactivé puis activé. Contrôler les résultats filtrés, retirer le partage et vérifier que le contexte suivant exclut l’échange contenant les IP. Demander quels changements nécessiterait un déplacement vers une zone existante. Vérifier la distinction entre faits et hypothèses, sans plan applicable ni opération dans **Activité**.

## 4. Réseau

- [ ] **4.0 · Fiabilité des lectures.** Comparer le bandeau des bridges à **Lire les réseaux**, retrouver une IP secondaire et son préfixe dans le filtre **Instances** et ouvrir la fiche. Distinguer les routes non consultées des routes vérifiées avant et après **Lire le réseau**. Comparer les sources si elles divergent. Vérifier qu’un changement de profil OPNsense ou une actualisation SSH retire les résultats antérieurs. Utiliser uniquement les doubles de tests pour provoquer un changement de VLAN en cours de lecture ou un double marquage.

- [ ] **4.1 · Correspondance.** Sur **Réseau**, retrouver une zone sans tag et deux VLAN d’un même bridge. Comparer les MAC des cartes de la VM OPNsense dans Proxmox aux interfaces de l’appliance. Vérifier pour chaque zone le bridge, le VLAN, le sous-réseau, la passerelle utilisée par les invités et l’interface. **Applications** propose la même association.
- [ ] **4.2 · Invités et adresses.** Prendre un invité à deux cartes sur des zones différentes et un CT en DHCP. Vérifier chaque IP sur la bonne carte et dans la bonne zone. Contrôler qu’un bridge vide reste visible et qu’une adresse interne à Docker n’est pas attribuée à une carte Proxmox.
- [ ] **4.3 · Incertitude.** Essayer un profil sans accès aux interfaces puis une correspondance ambiguë, par exemple plusieurs VLAN pour une même MAC sans tag identifiable. Les invités connus restent visibles. PiVErt signale les champs manquants ou ambigus sans inventer d’interface, de sous-réseau ni de passerelle.
- [ ] **4.4 · Nommage local.** Renommer une zone puis rouvrir PiVErt. Son nom reste associé au bon hôte, bridge et VLAN. Les noms et les configurations dans Proxmox et OPNsense restent inchangés.

## Vérification OPNsense avant les phases 5 à 8

**Après validation de la phase 4 et avant la phase 5**, relever sur l’appliance du lab la version, les extensions pertinentes et les droits du compte. Commencer en lecture seule. Distinguer une fonction absente, un accès refusé et une capacité non vérifiée. Les noms d’API ci-dessous sont des pistes à tester.

| ID | Essai sur l’appliance | Preuve à consigner |
| --- | --- | --- |
| O1 | Comparer les règles de l’interface et toutes les pages de résultats de `filter`, y compris une règle sans préfixe et les règles historiques présentes. Contrôler l’ordre et la disponibilité de `move_rule_before`. | Règles visibles, absentes ou limitées en lecture, ordre réel et droits. Aucune migration implicite. |
| O2 | Examiner `alias`, `alias_util` et `find_references` pour une adresse de test. | Références trouvées et manquantes, alias partagés et limites pour le déplacement. |
| O3 | Examiner `vlan_settings` et `assignment`. Distinguer création du VLAN, affectation, activation et configuration de l’IP. | Pour chaque étape, donnée relue dans OPNsense et persistance après application. Une affectation seule ne prouve pas que l’IP est en service. |
| O4 | Identifier comment restaurer séparément les règles et les interfaces après erreur ou perte de session. | Portée, délai, déclenchement et résultat vérifié du retour arrière, ou absence de mécanisme. |

Si une preuve exige une écriture, obtenir d’abord un accord spécifique pour l’essai isolé et son annulation. Vérifier le moyen de récupération avant de toucher au réseau. Présenter les résultats et les obstacles avant de poursuivre. Ne pas annoncer une capacité non démontrée ni lancer une opération qui en dépend.

## 5. Pare-feu

- [ ] **5.1 · Règles par invité.** Choisir le CT A avec des règles qui le désignent en source, en destination et via un alias. Comparer à Proxmox et OPNsense les règles affichées, leur origine, leur ordre, leur sens et leur état. Vérifier une règle sans préfixe PiVErt et l’absence d’une règle sans rapport avec A. Une lecture incomplète doit être signalée, sans conclure « aucune règle ».
- [ ] **5.2 · Cycle d’une règle.** Sur chaque pare-feu, isoler son effet en gardant l’autre constant. Créer une règle de test désactivée, l’activer, en modifier le port, la désactiver puis la supprimer. Relire après chaque application. Avec de nouvelles connexions, vérifier le port ouvert puis fermé pour le client autorisé et le refus continu pour le client exclu. Les autres règles gardent leur ordre et leurs valeurs.
- [ ] **5.3 · Conflit et erreur.** Modifier la règle de test dans sa console entre plan et application. Vérifier que PiVErt refuse d’écraser la modification. En cas de rechargement refusé, distinguer la règle enregistrée de celle en vigueur et détailler la récupération dans **Activité**.
- [ ] **5.4 · Décider pour les alias.** Sur une règle de test, comparer un changement d’IP avec et sans alias dédié. Vérifier les références, les accès réels, la remise en état et l’absence d’effet sur un autre invité. Consigner le choix et ses limites pour la phase 6. Ne pas modifier un alias partagé sans connaître ses usages.

## 6. Déplacement

- [ ] **6.1 · Plan.** Choisir la carte du CT A et une autre zone. Le plan propose une nouvelle IP et sa passerelle. Comparer les valeurs actuelles et proposées pour le bridge, le VLAN, l’IP avec préfixe, la passerelle, les règles des deux pare-feu et les éventuels alias. Contrôler la disponibilité de l’IP dans le lab et la revérifier avant bascule. Une IP déjà prise, une passerelle incohérente ou un impact indéterminé bloque l’écriture. L’absence de réponse à un ping ne suffit pas à déclarer une adresse libre.
- [ ] **6.2 · Déplacer le CT.** Suivre dans **Activité** la préparation et la relecture des règles désactivées, le changement de carte et d’IP, le test de la passerelle **depuis le CT**, puis la bascule des règles ou de l’alias, le rechargement et la relecture. Comparer les deux consoles, la route dans le CT et **Réseau**. Vérifier l’accès du client autorisé, le refus du client exclu et l’absence d’autorisation résiduelle vers l’ancienne IP.
- [ ] **6.3 · Retour arrière.** Sur la zone isolée, tester un échec du contrôle de passerelle, puis un échec après le début de la bascule des règles. Vérifier la restitution de la carte d’origine, de l’IP, de la passerelle, des règles et des alias. Seules les règles préparées pour cette opération sont retirées. Retester les accès initiaux. Si la restauration est partielle, **Activité** précise ce qui reste à corriger.
- [ ] **6.4 · VM.** Si la VM B ne dispose ni de cloud-init utilisable ni d’un agent capable de changer l’IP, le plan indique l’intervention nécessaire dans la VM. Annuler et vérifier que rien n’a bougé. Avec un mécanisme disponible, contrôler l’IP effective et la passerelle depuis la VM avant toute bascule des accès. Une carte déplacée seule ne suffit pas à valider le déplacement.

## 7. Cycle de vie

Utiliser des clones jetables de CT et de VM, sur un stockage compatible avec chaque opération. Vérifier les sauvegardes nécessaires et les pertes annoncées avant tout essai destructif.

- [ ] **7.1 · Restaurer un snapshot.** Créer un fichier témoin, prendre un snapshot, modifier le fichier puis restaurer. Le plan nomme le snapshot, les données postérieures menacées et l’arrêt éventuel. Vérifier la tâche Proxmox, l’état de l’invité et le contenu initial du fichier.
- [ ] **7.2 · Supprimer un snapshot.** Avec deux snapshots, annuler puis appliquer la suppression de l’un d’eux. Seul celui sélectionné disparaît de Proxmox et de PiVErt. Le fichier courant et l’autre snapshot sont intacts.
- [ ] **7.3 · Retirer une carte.** Retirer la carte secondaire identifiée par son emplacement et sa MAC. Vérifier que la carte principale, la route et les autres options restent intactes. Contrôler dans Proxmox et dans l’invité toute modification en attente de redémarrage.
- [ ] **7.4 · Agrandir un disque.** Demander une augmentation de 1 Gio. Comparer l’emplacement, le stockage et la taille finale au plan. Vérifier la taille vue par l’invité en distinguant disque, partition et système de fichiers. Un second clic ne doit pas ajouter un autre Gio. Une réduction est refusée.
- [ ] **7.5 · Supprimer un invité.** Sur le clone arrêté, vérifier nom, type, VMID, disques concernés, dépendances et caractère irréversible. Annuler puis, après accord explicite de suppression, appliquer un nouveau plan. Seuls le clone et les volumes annoncés disparaissent. L’original, les sauvegardes et les ressources voisines sont intacts.

## 8. Gestion des zones

- [ ] **8.1 · Vérifier la récupération avant application.** Choisir un réseau isolé. Lire dans le plan les changements sur chaque système, l’ordre des rechargements, l’impact sur l’accès d’administration et la procédure de restauration. Vérifier l’état initial sauvegardé, un accès console indépendant et une reprise utilisable même si SSH tombe. Si la reprise n’est pas démontrée, arrêter avant écriture.
- [ ] **8.2 · Créer.** Tester successivement un bridge dédié et un VLAN sur un bridge existant. Vérifier le rattachement de la VM OPNsense, l’interface active, l’adresse, le préfixe et la passerelle dans les deux consoles et **Réseau**. Depuis un invité de test, joindre la passerelle. Vérifier que l’administration reste accessible.
- [ ] **8.3 · Modifier.** Modifier un paramètre réseau de la zone d’essai, par exemple le VLAN. Le plan recense les cartes et règles liées. Après application, vérifier la cohérence des deux systèmes, la connectivité attendue et l’intégrité des autres zones.
- [ ] **8.4 · Échec intermédiaire.** Sur le réseau d’essai uniquement, provoquer avec accord un échec après le premier changement. Tester la reprise prévue sans dépendre de la session SSH initiale. Comparer les configurations restaurées aux états de départ et vérifier les accès depuis une nouvelle session. Un échec de récupération reste visible.
- [ ] **8.5 · Supprimer.** Préparer la suppression d’une zone utilisée. Vérifier que les dépendances bloquantes sont identifiées et préservées. Sur une zone d’essai libérée, appliquer la suppression autorisée. Vérifier que seuls l’interface et le bridge ou VLAN prévus ont disparu. Le bridge partagé, les autres zones et l’accès d’administration restent disponibles.

## Fiche de validation

À renseigner localement pour chaque essai. Utiliser des noms fictifs pour tout extrait partagé.

| Phase et scénario | Date et version | État initial et action autorisée | Résultat dans PiVErt | Vérification indépendante et remise en état | Verdict |
| --- | --- | --- | --- | --- | --- |
| | | | | | À tester |
