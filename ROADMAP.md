# Feuille de route de PiVErt

## Cap actuel

PiVErt permet à Pili d’agir sur un serveur Proxmox, du besoin exprimé jusqu’au résultat vérifié. Chaque modification passe par un plan approuvé. [Le concept en bref](README.md#comment-ça-marche)

**Priorités** · Accomplir la demande de bout en bout, garder un parcours simple et conserver les menus en place.

**Plus tard** · Ouvrir Pili à d’autres fournisseurs d’IA, dont Anthropic, et à des modèles ouverts. Pili utilise aujourd’hui la connexion ChatGPT. Mesurer la réussite des demandes et leur consommation.

**À confirmer sur des installations réelles** · Les parcours sont vérifiés avec des serveurs et un modèle simulés. Le déploiement d’une application avec ses accès Proxmox et OPNsense et les opérations de Pili restent à confirmer sur des configurations variées.

Voir [les commits de chaque version](docs/versions.md), [le journal des versions](CHANGELOG.md) et [le guide de contribution](CONTRIBUTING.md).

## Jalons

| Version | Objectif |
| --- | --- |
| v1.0 | Première publication communautaire |
| v1.1 | Sauvegarde des cartographies et inventaires |
| v1.2 | Gestion de plusieurs hôtes |
| v1.3 | Connexion à l'API Proxmox en lecture seule |
| v1.4 | Historique et comparaison entre deux dates |
| v1.5 | Supervision et notifications |
| v1.6 | Documentation et rapports automatiques |
| v1.7 | Clusters et gestion des sauvegardes |
| v1.8 | Mode serveur Docker et multi-utilisateurs |
| v1.9 | Intégration OPNsense et IPAM |
| v2.0 | Administration et déploiements réels avec validations |
| v2.1 | IA locale et fournisseurs configurables |
| v2.2 | Extensions, intégrations et CLI |
| v2.3 | Distribution multiplateforme et signatures |
| v2.3.0-rc.2 | Carte inter-hôtes, mesures en direct, contrôles de compatibilité et accès d’équipe |
| v2.3.0 | PiVErt Desktop, gestion des CT, Docker et Compose, consoles intégrées |
| v2.4.0 | Administration des CT et VM, clés SSH, ressources, réseau, catalogue sur l’hôte et gestion des accès OPNsense |
| v2.5.0 | Déploiement d’une application Docker dans un nouveau CT avec configuration automatique de ses accès Proxmox et OPNsense |
| v2.5.12 à v2.5.15 | Assistante intégrée à PiVErt, lectures du serveur et plans à approuver |
| v2.5.16 à v2.5.19 | API native de Proxmox, commandes SSH approuvées et analyse de leurs résultats |
| v2.5.20 à v2.5.24 | Reprise des discussions et des connexions, topologie réorganisable. L’assistante prend le nom de Pili |
| v2.5.25 à v2.5.27 | Tâches longues, plans successifs dans une demande, interfaces et API OPNsense |
| v2.5.28 | Mémoire des résultats par outil, choix SSH et délégation des accords pour une demande |
| v2.5.29 | Code PIN du coffre, délégation maintenue après un échec SSH compris |
| v2.5.30 | Reprise d’une discussion après une longue réponse contenant des emojis |

## Comment lire cette liste

Cette liste recense les fonctions du projet et leurs objectifs. Elle ne constitue pas un bilan de validation sur le terrain. Depuis la version 2.5.0, les [publications automatiques](docs/distribution.md#mises-à-jour-et-publication) ciblent uniquement Windows x64. Le déploiement d’applications Docker sur Proxmox reste inclus dans PiVErt Desktop.

Les essais automatisés des connecteurs utilisent des réponses de test. L’IPAM est déclaratif. Les liens entre hôtes sont déduits des relevés. L’import Compose affiche un aperçu, les intégrations sont détaillées dans [le guide de l’API et de la CLI](docs/integrations.md), et les écritures Proxmox restent expérimentales. Les rapports PDF passent par la boîte de dialogue d’impression.

## 🏢 Gestion multi-infrastructures

- Gestion de plusieurs hôtes Proxmox indépendants
- Gestion des clusters Proxmox
- Gestion de plusieurs datacenters
- Gestion de plusieurs sites géographiques
- Gestion multi-clients pour les prestataires informatiques
- Regroupement des infrastructures par dossiers et étiquettes
- Tableau de bord consolidé
- Recherche globale des VM et conteneurs
- Cartographie inter-hôtes
- Visualisation des ressources disponibles sur l'ensemble du parc

## 📸 Historisation et suivi des changements

- Sauvegarde permanente des inventaires
- Base de données locale
- Inventaires automatiques planifiés
- Conservation configurable de l'historique
- Comparaison entre deux dates
- Détection des VM et CT ajoutés ou supprimés
- Détection des modifications de ressources
- Détection des changements de VLAN et de bridge
- Détection des changements de configuration réseau
- Historique graphique de l'infrastructure
- Sauvegarde et restauration des cartographies
- Gestion de versions des configurations souhaitées

## 📊 Supervision et métriques

- Métriques CPU, RAM et stockage en temps réel
- Historique de consommation des ressources
- Graphiques personnalisables
- Surveillance des performances réseau
- Surveillance de la disponibilité des hôtes
- Surveillance des VM et conteneurs
- Détection des ressources sous-utilisées
- Estimation de saturation des stockages
- Prévisions des besoins en capacité
- Supervision de l'état des clusters et de la haute disponibilité
- Intégration Prometheus et Grafana

## 🔔 Notifications et alertes

- Centre de notifications
- Seuils d'alerte personnalisables
- Notification des changements d'infrastructure
- Alertes de saturation des ressources
- Alertes d'indisponibilité
- Notifications par e-mail
- Notifications Discord
- Notifications Telegram
- Notifications Microsoft Teams
- Webhooks personnalisés
- Rapports quotidiens et hebdomadaires
- Fenêtres de maintenance

## 🛡️ Audit et conformité

- Audit des configurations Proxmox
- Vérification des bonnes pratiques réseau
- Vérification de l'état du filtrage
- Contrôle des écarts avec une configuration de référence
- Vérification des permissions et comptes utilisateurs
- Inventaire des versions installées
- Suivi des mises à jour disponibles
- Indicateurs de conformité personnalisables
- Historique des résultats d'audit
- Recommandations de correction

## 📄 Documentation automatique

- Génération de rapports PDF
- Export Excel et CSV
- Export des cartographies en PNG et SVG
- Export des diagrammes Mermaid et Draw.io
- Documentation automatique de l'infrastructure
- Génération d'un dossier technique par client
- Rapports personnalisables avec logo et identité visuelle
- Génération de tableaux d'adressage IP
- Rapports de changements entre deux inventaires
- Génération et envoi automatique de rapports

## 👥 Gestion des utilisateurs

- Mode serveur centralisé auto-hébergé
- Authentification locale
- Gestion multi-utilisateurs
- Gestion des groupes
- Permissions par rôle (RBAC)
- Permissions par infrastructure et par client
- Authentification LDAP et Active Directory par LDAPS
- Authentification SSO et OpenID Connect
- Authentification à deux facteurs
- Journal des actions utilisateurs
- Partage de cartographies en lecture seule

## 🌍 Gestion réseau avancée

- Gestion de plusieurs bridges
- Gestion de plusieurs interfaces par instance
- Prise en charge d'IPv6
- Prise en charge des sous-réseaux CIDR personnalisés
- Gestion centralisée des adresses IP (IPAM)
- Visualisation des plages DHCP
- Gestion des réservations IP
- Cartographie des équipements physiques
- Visualisation des dépendances entre services
- Gestion de plusieurs VM OPNsense
- Intégration de l'API OPNsense
- Intégration du SDN Proxmox

## ⚙️ Administration et déploiement

- Connexion à l'API REST Proxmox
- Authentification par jeton API
- Création réelle de conteneurs LXC
- Création réelle de machines virtuelles
- Gestion du démarrage, de l'arrêt et du redémarrage
- Clonage des instances
- Gestion des modèles et images par liste autorisée et vérification sur le nœud
- Gestion des snapshots
- Migration entre les nœuds
- Déploiement d'applications depuis le catalogue
- Import de fichiers Docker Compose
- Prévisualisation des opérations avant exécution
- Validation manuelle des opérations sensibles
- Suivi des tâches Proxmox
- Gestion des échecs et des possibilités de retour arrière

## 💾 Sauvegardes et restauration

- Intégration Proxmox Backup Server
- Inventaire des sauvegardes disponibles
- Visualisation des politiques de sauvegarde
- Détection des instances sans sauvegarde récente
- Suivi de l'état des dernières sauvegardes
- Calendrier des sauvegardes
- Estimation de l'espace de stockage nécessaire
- Suivi des tests de restauration
- Sauvegarde de la configuration de PiVErt

## 🧠 Intelligence artificielle avancée

- Prise en charge des modèles locaux via Ollama
- Prise en charge de plusieurs fournisseurs d'IA
- Analyse comparative de plusieurs infrastructures
- Explication automatique des changements détectés
- Suggestions d'optimisation des ressources
- Génération automatique de documentation
- Assistance à la conception d'une architecture réseau
- Analyse de compatibilité avant déploiement (contrôles serveur et avis IA facultatif)
- Génération de plans de migration
- Mode entièrement local et confidentiel

## 🔌 Intégrations et extensibilité

- API REST propre à PiVErt
- Système d'extensions communautaires
- Catalogue d'applications communautaire
- Intégration Ansible
- Intégration Terraform et OpenTofu
- Intégration NetBox
- Intégration Home Assistant
- Intégration Uptime Kuma
- Intégration Caddy
- Intégration des outils de gestion DNS
- Interface en ligne de commande

## 🐳 Distribution et installation

- Image Docker officielle du projet sur GHCR jusqu’à la version 2.4.0
- Installation Docker Compose
- Installation dans un conteneur LXC
- Version portable Linux
- Version portable macOS
- Installation simplifiée depuis GitHub
- Vérification automatique des mises à jour
- Publication automatisée des versions avec GitHub Actions
- Empreintes et signatures des distributions
- [ ] Démonstration publique avec infrastructure fictive
