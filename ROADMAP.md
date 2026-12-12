# Feuille de route de Pivert

Les cases indiquent les fonctionnalités livrées sur cette branche. Un connecteur testé avec un service simulé reste à valider sur le matériel cible. Voir [le journal des versions](CHANGELOG.md) et [le guide de contribution](CONTRIBUTING.md).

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

## 🏢 Gestion multi-infrastructures

- [x] Gestion de plusieurs hôtes Proxmox indépendants
- [ ] Gestion des clusters Proxmox
- [x] Gestion de plusieurs datacenters
- [x] Gestion de plusieurs sites géographiques
- [x] Gestion multi-clients pour les prestataires informatiques
- [x] Regroupement des infrastructures par dossiers et étiquettes
- [x] Tableau de bord consolidé
- [x] Recherche globale des VM et conteneurs
- [ ] Cartographie inter-hôtes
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

- [ ] Métriques CPU, RAM et stockage en temps réel
- [x] Historique de consommation des ressources
- [x] Graphiques personnalisables
- [x] Surveillance des performances réseau
- [x] Surveillance de la disponibilité des hôtes
- [x] Surveillance des VM et conteneurs
- [x] Détection des ressources sous-utilisées
- [x] Estimation de saturation des stockages
- [x] Prévisions des besoins en capacité
- [ ] Supervision de l'état des clusters et de la haute disponibilité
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

- [ ] Audit des configurations Proxmox
- [ ] Vérification des bonnes pratiques réseau
- [x] Vérification de l'état du filtrage
- [x] Contrôle des écarts avec une configuration de référence
- [ ] Vérification des permissions et comptes utilisateurs
- [ ] Inventaire des versions installées
- [ ] Suivi des mises à jour disponibles
- [ ] Indicateurs de conformité personnalisables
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
- [ ] Génération de tableaux d'adressage IP
- [x] Rapports de changements entre deux inventaires
- [x] Génération et envoi automatique de rapports

## 👥 Gestion des utilisateurs

- [ ] Mode serveur centralisé auto-hébergé
- [ ] Authentification locale
- [ ] Gestion multi-utilisateurs
- [ ] Gestion des groupes
- [ ] Permissions par rôle (RBAC)
- [ ] Permissions par infrastructure et par client
- [ ] Authentification LDAP et Active Directory
- [ ] Authentification SSO et OpenID Connect
- [ ] Authentification à deux facteurs
- [ ] Journal des actions utilisateurs
- [ ] Partage de cartographies en lecture seule

## 🌍 Gestion réseau avancée

- [ ] Gestion de plusieurs bridges
- [ ] Gestion de plusieurs interfaces par instance
- [ ] Prise en charge d'IPv6
- [ ] Prise en charge des sous-réseaux CIDR personnalisés
- [ ] Gestion centralisée des adresses IP (IPAM)
- [ ] Visualisation des plages DHCP
- [ ] Gestion des réservations IP
- [ ] Cartographie des équipements physiques
- [ ] Visualisation des dépendances entre services
- [ ] Gestion de plusieurs VM OPNsense
- [ ] Intégration de l'API OPNsense
- [ ] Intégration du SDN Proxmox

## ⚙️ Administration et déploiement réel

- [x] Connexion à l'API REST Proxmox
- [x] Authentification par jeton API
- [ ] Création réelle de conteneurs LXC
- [ ] Création réelle de machines virtuelles
- [ ] Gestion du démarrage, de l'arrêt et du redémarrage
- [ ] Clonage des instances
- [ ] Gestion des modèles et images
- [ ] Gestion des snapshots
- [ ] Migration entre les nœuds
- [ ] Déploiement d'applications depuis le catalogue
- [ ] Import de fichiers Docker Compose
- [ ] Prévisualisation des opérations avant exécution
- [ ] Validation manuelle des opérations sensibles
- [ ] Suivi des tâches Proxmox
- [ ] Gestion des échecs et des possibilités de retour arrière

## 💾 Sauvegardes et restauration

- [ ] Intégration Proxmox Backup Server
- [ ] Inventaire des sauvegardes disponibles
- [ ] Visualisation des politiques de sauvegarde
- [ ] Détection des instances sans sauvegarde récente
- [ ] Suivi de l'état des dernières sauvegardes
- [ ] Calendrier des sauvegardes
- [ ] Estimation de l'espace de stockage nécessaire
- [ ] Suivi des tests de restauration
- [ ] Sauvegarde de la configuration de Pivert

## 🧠 Intelligence artificielle avancée

- [ ] Prise en charge des modèles locaux via Ollama
- [ ] Prise en charge de plusieurs fournisseurs d'IA
- [ ] Analyse comparative de plusieurs infrastructures
- [ ] Explication automatique des changements détectés
- [ ] Suggestions d'optimisation des ressources
- [ ] Génération automatique de documentation
- [ ] Assistance à la conception d'une architecture réseau
- [ ] Analyse de compatibilité avant déploiement
- [ ] Génération de plans de migration
- [ ] Mode entièrement local et confidentiel

## 🔌 Intégrations et extensibilité

- [ ] API REST propre à Pivert
- [ ] Système d'extensions communautaires
- [ ] Catalogue d'applications communautaire
- [ ] Intégration Ansible
- [ ] Intégration Terraform et OpenTofu
- [ ] Intégration NetBox
- [ ] Intégration Home Assistant
- [ ] Intégration Uptime Kuma
- [ ] Intégration Caddy
- [ ] Intégration des outils de gestion DNS
- [ ] Interface en ligne de commande

## 🐳 Distribution et installation

- [ ] Image Docker officielle du projet
- [ ] Installation Docker Compose
- [ ] Installation dans un conteneur LXC
- [ ] Version portable Linux
- [ ] Version portable macOS
- [ ] Installation simplifiée depuis GitHub
- [ ] Vérification automatique des mises à jour
- [ ] Publication automatisée des versions avec GitHub Actions
- [ ] Empreintes et signatures des distributions
- [ ] Démonstration publique avec infrastructure fictive
