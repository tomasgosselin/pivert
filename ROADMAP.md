# Feuille de route de PiVErt

Les cases indiquent les fonctionnalités livrées sur cette branche. Un connecteur testé avec un service simulé reste à valider sur le matériel cible. Voir [les commits de chaque version](docs/versions.md), [le journal des versions](CHANGELOG.md) et [le guide de contribution](CONTRIBUTING.md).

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

## Comment lire cette liste

Les cases cochées indiquent une fonction présente dans la branche. La CI construit et teste les paquets sur les branches. Un tag de version déclenche aussi la publication des paquets sur GitHub et de l’image sur GHCR. Les [instructions de distribution](docs/distribution.md) décrivent les déclencheurs.

Les connecteurs sont validés avec des réponses de test. L’IPAM est déclaratif. Les liens entre hôtes sont déduits des relevés. L’import Compose affiche un aperçu, les intégrations sont détaillées dans [le guide de l’API et de la CLI](docs/integrations.md), et les écritures Proxmox restent expérimentales. Les rapports PDF passent par la boîte de dialogue d’impression.

## 🏢 Gestion multi-infrastructures

- [x] Gestion de plusieurs hôtes Proxmox indépendants
- [x] Gestion des clusters Proxmox
- [x] Gestion de plusieurs datacenters
- [x] Gestion de plusieurs sites géographiques
- [x] Gestion multi-clients pour les prestataires informatiques
- [x] Regroupement des infrastructures par dossiers et étiquettes
- [x] Tableau de bord consolidé
- [x] Recherche globale des VM et conteneurs
- [x] Cartographie inter-hôtes
- [x] Visualisation des ressources disponibles sur l'ensemble du parc

## 📸 Historisation et suivi des changements

- [x] Sauvegarde permanente des inventaires
- [x] Base de données locale
- [x] Inventaires automatiques planifiés
- [x] Conservation configurable de l'historique
- [x] Comparaison entre deux dates
- [x] Détection des VM et CT ajoutés ou supprimés
- [x] Détection des modifications de ressources
- [x] Détection des changements de VLAN et de bridge
- [x] Détection des changements de configuration réseau
- [x] Historique graphique de l'infrastructure
- [x] Sauvegarde et restauration des cartographies
- [x] Gestion de versions des configurations souhaitées

## 📊 Supervision et métriques

- [x] Métriques CPU, RAM et stockage en temps réel
- [x] Historique de consommation des ressources
- [x] Graphiques personnalisables
- [x] Surveillance des performances réseau
- [x] Surveillance de la disponibilité des hôtes
- [x] Surveillance des VM et conteneurs
- [x] Détection des ressources sous-utilisées
- [x] Estimation de saturation des stockages
- [x] Prévisions des besoins en capacité
- [x] Supervision de l'état des clusters et de la haute disponibilité
- [x] Intégration Prometheus et Grafana

## 🔔 Notifications et alertes

- [x] Centre de notifications
- [x] Seuils d'alerte personnalisables
- [x] Notification des changements d'infrastructure
- [x] Alertes de saturation des ressources
- [x] Alertes d'indisponibilité
- [x] Notifications par e-mail
- [x] Notifications Discord
- [x] Notifications Telegram
- [x] Notifications Microsoft Teams
- [x] Webhooks personnalisés
- [x] Rapports quotidiens et hebdomadaires
- [x] Fenêtres de maintenance

## 🛡️ Audit et conformité

- [x] Audit des configurations Proxmox
- [x] Vérification des bonnes pratiques réseau
- [x] Vérification de l'état du filtrage
- [x] Contrôle des écarts avec une configuration de référence
- [x] Vérification des permissions et comptes utilisateurs
- [x] Inventaire des versions installées
- [x] Suivi des mises à jour disponibles
- [x] Indicateurs de conformité personnalisables
- [x] Historique des résultats d'audit
- [x] Recommandations de correction

## 📄 Documentation automatique

- [x] Génération de rapports PDF
- [x] Export Excel et CSV
- [x] Export des cartographies en PNG et SVG
- [x] Export des diagrammes Mermaid et Draw.io
- [x] Documentation automatique de l'infrastructure
- [x] Génération d'un dossier technique par client
- [x] Rapports personnalisables avec logo et identité visuelle
- [x] Génération de tableaux d'adressage IP
- [x] Rapports de changements entre deux inventaires
- [x] Génération et envoi automatique de rapports

## 👥 Gestion des utilisateurs

- [x] Mode serveur centralisé auto-hébergé
- [x] Authentification locale
- [x] Gestion multi-utilisateurs
- [x] Gestion des groupes
- [x] Permissions par rôle (RBAC)
- [x] Permissions par infrastructure et par client
- [x] Authentification LDAP et Active Directory par LDAPS
- [x] Authentification SSO et OpenID Connect
- [x] Authentification à deux facteurs
- [x] Journal des actions utilisateurs
- [x] Partage de cartographies en lecture seule

## 🌍 Gestion réseau avancée

- [x] Gestion de plusieurs bridges
- [x] Gestion de plusieurs interfaces par instance
- [x] Prise en charge d'IPv6
- [x] Prise en charge des sous-réseaux CIDR personnalisés
- [x] Gestion centralisée des adresses IP (IPAM)
- [x] Visualisation des plages DHCP
- [x] Gestion des réservations IP
- [x] Cartographie des équipements physiques
- [x] Visualisation des dépendances entre services
- [x] Gestion de plusieurs VM OPNsense
- [x] Intégration de l'API OPNsense
- [x] Intégration du SDN Proxmox

## ⚙️ Administration et déploiement réel

- [x] Connexion à l'API REST Proxmox
- [x] Authentification par jeton API
- [x] Création réelle de conteneurs LXC
- [x] Création réelle de machines virtuelles
- [x] Gestion du démarrage, de l'arrêt et du redémarrage
- [x] Clonage des instances
- [x] Gestion des modèles et images par liste autorisée et vérification sur le nœud
- [x] Gestion des snapshots
- [x] Migration entre les nœuds
- [x] Déploiement d'applications depuis le catalogue
- [x] Import de fichiers Docker Compose
- [x] Prévisualisation des opérations avant exécution
- [x] Validation manuelle des opérations sensibles
- [x] Suivi des tâches Proxmox
- [x] Gestion des échecs et des possibilités de retour arrière

## 💾 Sauvegardes et restauration

- [x] Intégration Proxmox Backup Server
- [x] Inventaire des sauvegardes disponibles
- [x] Visualisation des politiques de sauvegarde
- [x] Détection des instances sans sauvegarde récente
- [x] Suivi de l'état des dernières sauvegardes
- [x] Calendrier des sauvegardes
- [x] Estimation de l'espace de stockage nécessaire
- [x] Suivi des tests de restauration
- [x] Sauvegarde de la configuration de PiVErt

## 🧠 Intelligence artificielle avancée

- [x] Prise en charge des modèles locaux via Ollama
- [x] Prise en charge de plusieurs fournisseurs d'IA
- [x] Analyse comparative de plusieurs infrastructures
- [x] Explication automatique des changements détectés
- [x] Suggestions d'optimisation des ressources
- [x] Génération automatique de documentation
- [x] Assistance à la conception d'une architecture réseau
- [x] Analyse de compatibilité avant déploiement (contrôles serveur et avis IA facultatif)
- [x] Génération de plans de migration
- [x] Mode entièrement local et confidentiel

## 🔌 Intégrations et extensibilité

- [x] API REST propre à PiVErt
- [x] Système d'extensions communautaires
- [x] Catalogue d'applications communautaire
- [x] Intégration Ansible
- [x] Intégration Terraform et OpenTofu
- [x] Intégration NetBox
- [x] Intégration Home Assistant
- [x] Intégration Uptime Kuma
- [x] Intégration Caddy
- [x] Intégration des outils de gestion DNS
- [x] Interface en ligne de commande

## 🐳 Distribution et installation

- [x] Image Docker officielle du projet sur GHCR pour chaque publication
- [x] Installation Docker Compose
- [x] Installation dans un conteneur LXC
- [x] Version portable Linux
- [x] Version portable macOS
- [x] Installation simplifiée depuis GitHub
- [x] Vérification automatique des mises à jour
- [x] Publication automatisée des versions avec GitHub Actions
- [x] Empreintes et signatures des distributions
- [ ] Démonstration publique avec infrastructure fictive
