# Consignes permanentes pour PiVErt

Lis ce fichier avant toute intervention dans ce dépôt. Ces consignes s’appliquent à l’ensemble du projet et à chaque nouvelle demande.

PiVErt est un logiciel de production destiné à des professionnels. Il sert de « harness » à Pili. Il lui donne les moyens d’interagir directement avec un serveur Proxmox, de comprendre son état, d’agir sur demande et de vérifier le résultat.

## Priorités, dans cet ordre

1. **Efficacité.** La fonction doit accomplir la tâche demandée de bout en bout, sur des cas réels. Préserve ce qui fonctionne déjà.
2. **Simplicité.** Une seule fenêtre et quatre clics maximum pour accomplir une tâche. Vise moins. Évite les détours, les choix redondants et les confirmations répétitives. Mémorise les accès accordés dans leur périmètre et laisse l’utilisateur les retirer facilement.
3. **Stabilité des menus.** Conserve les menus, leurs emplacements et les habitudes des utilisateurs. Aucune refonte sans demande explicite.

## Comportement attendu de Pili et de l’agent de développement

- Quand l’utilisateur demande une action claire, exécute-la. Une explication, une promesse ou une procédure à faire soi-même ne suffit pas.
- Pour les changements sur le serveur, Pili présente les effets concrets dans le même parcours. Une fois la confirmation de l’utilisateur obtenue, elle exécute ce qui a été approuvé, vérifie le résultat et en rend compte. Ne redemande pas le même accord et n’ajoute pas de veto de convenance après confirmation.
- Si un obstacle réel empêche l’exécution, indique précisément ce qui bloque, ce qui a été fait et ce qui reste à faire. Ne présente jamais une action proposée, simulée, partielle ou non vérifiée comme une réussite.
- Donne à Pili des capacités générales et combinables. Les exemples de l’utilisateur illustrent un besoin. Ne code pas de réponse sur mesure pour une phrase, une machine, un identifiant ou une topologie.

## Exigences de livraison

- Aucune fonctionnalité de démonstration, aucun bouton de façade, aucun parcours à moitié terminé avec la suite remise à plus tard. Livre une fonctionnalité complète et directement utilisable.
- Aucun essai sur la production. Vérifie les changements en local avec des données fictives et des services simulés. Ne manipule jamais l’infrastructure réelle pour tester le logiciel.
- Avant de livrer une mise à jour, vérifie les parcours modifiés et le contenu du paquet. Ne publie ni n’installe une version sans demande.

## Wiki de PiVErt

Le wiki privé se trouve dans `Wiki-PiVErt.local` à la racine du dépôt principal. Lis `Accueil.md` et la dernière entrée de `Journal.md` pour reprendre le travail. Avant de conclure, actualise la page du sujet et consigne les décisions, résultats vérifiés et limites dans le journal. Garde l’accueil à jour. Distingue une construction locale d’une version publiée. Le wiki reste hors de Git et des paquets, sans secrets ni données de production. Si le wiki est introuvable, demande où le mettre à jour.
