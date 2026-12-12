# Opérations Proxmox en environnement de test

Les opérations réelles sont expérimentales. Les parcours automatisés utilisent un faux transport. Valide les paramètres sur un environnement jetable avant toute utilisation en production. La démo, les plans réseau, l’IA et Docker Compose ne déclenchent aucune écriture Proxmox.

## Prévisualisation

Ajoute un bloc `operations` au profil voulu dans `connections.json`. Les valeurs ci-dessous sont fictives. Conserve seulement les actions que tu souhaites proposer. Les restrictions côté Proxmox doivent correspondre aux ressources déléguées.

```json
{
  "operations": {
    "tokenEnv": "PIVERT_LAB_WRITER",
    "allow": ["start", "shutdown", "reboot", "snapshot", "clone", "createVM", "createCT", "migrate", "catalog"],
    "targets": ["pve02"],
    "stores": ["local-lvm"],
    "images": ["local:iso/installer.iso", "local:vztmpl/base.tar.zst"],
    "catalog": {"nginx": 9000}
  }
}
```

Le profil d’inventaire doit pouvoir lire les ressources et la configuration courante. Choisis **Mon parc → Outils → Opérations Proxmox → Préparer une opération**. La prévisualisation lit le nœud, l’état de l’invité et son empreinte de configuration. Pour une création, PiVErt vérifie le VMID, le type d’image et la capacité estimée. Les vérifications de droits, de compatibilité et de stockage définitives appartiennent à Proxmox.

- Les créations utilisent des volumes déjà présents dans les stockages indiqués. Un CT est non privilégié et arrêté. Une VM est préparée avec un lecteur ISO. Les cartes réseau et les accès de l’invité doivent être préparés séparément.
- Un déploiement du catalogue est un clone complet d’un modèle préinstallé par l’administrateur. Contrôle les identités, les clés et le réseau du clone avant de le démarrer. Les migrations proposées sont à froid.
- La commande d’arrêt demande un arrêt invité. L’action facultative `rollback` restaure un snapshot existant sur une instance arrêtée. **Elle peut écraser les données postérieures au snapshot.** Prépare une sauvegarde indépendante. Aucune compensation automatique n’est tentée en cas d’échec.
- **Docker Compose** affiche localement les noms des services, images et dépendances d’un fichier YAML de 256 Kio au maximum. Aucun secret, montage ou script n’est intégré à une opération distante.

## Modèles, images et compatibilité

Gère la liste autorisée de chaque profil dans `connections.json`. Déclare les ISO et les archives LXC dans `images`, les modèles dans `catalog` et les stockages de destination dans `stores`. Retirer une référence puis redémarrer le service la retire de PiVErt sans effacer le volume Proxmox. Dans **Outils → Modèles et images**, lance **Vérifier sur le nœud** pour contrôler les références. Un résultat inconnu indique par exemple des permissions de lecture insuffisantes. PiVErt ne charge et ne supprime aucun fichier sur les stockages.

La création vérifie la disponibilité de l’image, sa taille, le type de contenu du stockage, l’espace libre, les cœurs et la mémoire libre. L’identifiant, la taille et la date de l’image si disponible sont revalidés lors de la confirmation. Il ne s’agit pas d’une authentification cryptographique de son contenu. La migration à froid vérifie les ressources CPU et RAM et la présence des bridges actifs sur le nœud cible. Les stockages partagés, les périphériques physiques et les contraintes de CPU restent à contrôler. Les données manquantes bloquent la préparation lorsqu’elles sont nécessaires à ces contrôles. Voir les [attributs des volumes](https://github.com/proxmox/pve-storage/blob/master/src/PVE/API2/Storage/Content.pm) et [l’état des stockages](https://github.com/proxmox/pve-storage/blob/master/src/PVE/API2/Storage/Status.pm).

## Activation explicite

Seul un administrateur authentifié en [mode serveur](serveur.md) peut exécuter une opération. Le processus doit avoir démarré avec `PIVERT_ENABLE_WRITES=yes` et un jeton distinct de celui de lecture dans la variable désignée par `operations.tokenEnv`. Garde les jetons dans les secrets du service. Désactiver le paramètre et redémarrer remet le service en prévisualisation seule.

Le plan est conservé côté serveur pendant deux minutes et lié au compte. Pour confirmer, recopie la phrase affichée. Le serveur consomme la validation une seule fois et refait les vérifications avant de soumettre la demande. L’identifiant UPID permet de contrôler le résultat dans Proxmox. La fenêtre de suivi interroge la tâche toutes les trois secondes tant qu’elle reste ouverte. En cas d’interruption ou d’état incertain, consulte le journal et les tâches Proxmox avant toute nouvelle demande. Actualise ensuite le relevé.

Les plans en attente et les identifiants de suivi expirent au redémarrage du serveur. L’arrêt du serveur ne met pas fin à une tâche déjà soumise.
