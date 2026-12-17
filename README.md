# ![PiVErt — Your Proxmox VE network, mapped.](docs/brand/banner.png)

**Français** · [English](README.en.md)

**Demande ce que tu veux faire sur ton serveur Proxmox. Pili prépare le plan, tu l’approuves, PiVErt l’exécute et vérifie le résultat.**

PiVErt est une application Windows pour gérer un serveur Proxmox VE depuis ton poste. Tu peux utiliser les menus ou passer par **Pili**, son assistante intégrée. Elle lit l’état réel du serveur et travaille avec les mêmes connexions que toi.

[**Installer PiVErt**](https://github.com/tomasgosselin/pivert/releases/latest) · [Guide de Pili](docs/pili.md) · [Essayer sans serveur](#essayer-sans-serveur)

![Pili à côté de la carte d’un serveur fictif](docs/assistant.png)

## Comment ça marche

Un modèle d’IA seul peut expliquer une commande. Il ne voit pas ton serveur et ne sait pas si la commande a fonctionné. PiVErt lui sert de **harness** : il lui donne des outils, des limites et un moyen de contrôler le résultat.

1. **Demander.** Tu décris le résultat voulu avec tes mots.
2. **Lire.** Pili consulte les machines, le réseau et les réglages utiles, dans les limites que tu as autorisées.
3. **Proposer.** Elle affiche un plan avec la cible, les changements et leurs effets.
4. **Approuver.** Clique sur **Appliquer** pour ce plan. Pour déléguer aussi les suivants, coche [**Approuver à ma place**](docs/pili.md#approuver-la-suite-dune-demande) avant le clic. La délégation s’arrête à la fin de la demande.
5. **Vérifier.** PiVErt exécute les étapes, relit l’état du serveur et s’arrête au premier échec ou au premier doute.
6. **Garder une trace.** Le bilan reste dans la discussion et dans **Activité**.

## Ce que tu peux demander

| Tu demandes | Pili peut |
| --- | --- |
| « Qu’est-ce qui tourne dans mes conteneurs ? » | Relever les services, les conteneurs Docker et les ports publiés |
| « Qui se trouve dans cette zone réseau ? » | Rapprocher les bridges, les VLAN, les adresses et OPNsense |
| « Passe Paperless à 4 Go de RAM » | Préparer le changement, l’appliquer après accord et relire la valeur |
| « Clone ce CT puis démarre la copie » | Enchaîner deux plans avec accord manuel ou délégué |
| « Affecte ce port de mon routeur à Atelier » | Configurer l’interface par l’API OPNsense |
| « Trouve pourquoi ce service ne répond pas » | Proposer des commandes SSH, lire leur résultat et adapter la suite |

Pili utilise les fonctions que ton installation de Proxmox publie elle-même. Elle peut donc préparer des opérations qui n’ont pas de bouton dans PiVErt. Le [guide de Pili](docs/pili.md) détaille les accès, les plans et leurs limites.

## Et sans l’assistante

Les menus fonctionnent sans compte d’IA.

- **Gérer les CT et les VM** : ressources, réseau, démarrage, snapshots, clones, clés SSH et consoles.
- **Déployer une application Docker** dans un nouveau CT, avec ses accès Proxmox et OPNsense.
- **Voir le réseau** : zones, VLAN, topologie et écarts entre le dessin et le serveur.
- **Suivre un parc** : relevés, historique, alertes et documentation exportable.

## Installer

1. Télécharge [le MSI pour Windows x64](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.msi), installe-le et ouvre **Démarrer → PiVErt**. Il existe aussi un [exécutable portable](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.exe).
2. Dans **Vue d’ensemble → Connexion SSH**, vérifie l’empreinte du serveur, choisis ta clé et clique sur **Connecter le nœud**. Le [guide SSH](docs/inventaire.md#inventaire-ssh-facultatif) explique chaque choix.
3. Ouvre **Pili** avec l’icône aux étincelles et choisis **Continuer avec ChatGPT**. Il faut un compte dont le forfait peut être utilisé dans d’autres applications.

Pili fonctionne aujourd’hui avec ChatGPT. D’autres fournisseurs, dont Anthropic, et des modèles ouverts sont prévus pour plus tard.

Les versions suivantes s’installent depuis **Administration → Mises à jour**. Les publications actuelles ciblent Windows. Le [guide d’installation](docs/distribution.md) décrit les autres possibilités.

## Essayer sans serveur

Télécharge le [ZIP Windows](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.zip), extrais-le et ouvre `PiVErt/dist/PiVErt.html` dans ton navigateur. Choisis **Mon parc → Charger le parc fictif**. Cette démo fonctionne hors ligne avec trois serveurs inventés. Pili n’y est pas disponible.

## À savoir avant de l’utiliser

- **Tes droits sont ceux de PiVErt.** Les opérations s’exécutent avec le compte que tu connectes. Avec un compte root, une commande approuvée peut modifier tout le serveur.
- **Vérifie la portée de ton accord.** Pili peut se tromper. La délégation peut inclure des commandes SSH sur le nœud. **Reprendre la main** arrête les accords suivants. Les changements effectués restent en place. Garde une sauvegarde et un accès de secours.
- **Tes données.** Les clés SSH, les mots de passe enregistrés et le coffre restent sur ton poste. Les questions et les lectures que tu autorises sont envoyées à OpenAI. Le filtre masque les secrets qu’il reconnaît, sans garantie sur du texte libre.
- **Les tests automatiques utilisent des serveurs simulés.** Commence par une machine sans enjeu.

## Documentation

| Sujet | Guide |
| --- | --- |
| Pili, ses accès et ses opérations | [docs/pili.md](docs/pili.md) |
| Installation, gestion des CT et VM, déploiement, OPNsense | [docs/distribution.md](docs/distribution.md) |
| Connexion SSH, relevés, carte et simulation | [docs/inventaire.md](docs/inventaire.md) |
| Plusieurs serveurs, historique, alertes et exports | [docs/parc.md](docs/parc.md) |
| Utilisation en équipe | [docs/serveur.md](docs/serveur.md) |
| Ligne de commande et API | [docs/integrations.md](docs/integrations.md) |
| Compiler et contribuer | [CONTRIBUTING.md](CONTRIBUTING.md) |

[Journal des versions](CHANGELOG.md) · [Feuille de route](ROADMAP.md) · [Signaler un problème de sécurité](SECURITY.md)

## Contributeurs

- [@tomasgosselin](https://github.com/tomasgosselin), auteur et mainteneur du projet.
- **Codex**, assistant IA d’OpenAI, contribue au code, aux vérifications ciblées et à la documentation.

## Licence

PiVErt est distribué sous la [GNU Affero General Public License, version 3 uniquement](LICENSE) (`AGPL-3.0-only`). PiVErt est un projet indépendant. Les dépendances, dont Inter, Lucide et Simple Icons, conservent leurs licences respectives. Les marques représentées appartiennent à leurs titulaires.
