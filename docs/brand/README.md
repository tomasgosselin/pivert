# Identité visuelle de PiVErt

![PiVErt — Your Proxmox VE network, mapped.](banner.png)

Dans **PiVErt**, les trois majuscules forment **PVE**, les initiales de Proxmox Virtual Environment. Le nom se prononce « pivert ». Le pic vert porte trois nœuds reliés sur son aile. La bannière reprend leur disposition sur la grille de la cartographie.

## Présentation du dépôt

PiVErt maps Proxmox VE networks across hosts. Find VMs and LXC containers by VLAN, track configuration changes, and export diagrams and reports. Self-hosted, with an offline demo.

La description anglaise figure aussi dans le champ `description` de [package.json](../../package.json). Le nom technique `pivert` reste celui du dépôt, de la commande et du service.

| Fichier | Format | Usage |
| --- | --- | --- |
| [Symbole](../../public/pivert.svg) | SVG transparent | Icône de l’application et du navigateur |
| [Avatar](avatar.png) | PNG 512 × 512 | Profil carré ou circulaire |
| [Bannière](banner.png) | PNG 1 440 × 400 | En-tête du README |
| [Aperçu de partage](social.png) | PNG 1 280 × 640 | Présentation du projet dans un lien partagé |

## Couleurs et typographie

| Couleur | Valeur | Usage |
| --- | --- | --- |
| Émeraude | `#25DF99` | Aile et actions sur fond sombre |
| Vert forêt | `#087451` | Actions sur fond clair |
| Anthracite | `#0B1216` | Fond de l’application en mode sombre |
| Blanc cassé | `#F2FAF7` | Nom sur fond sombre |
| Corail | `#FF5C4E` | Crête |
| Ambre | `#FFBF53` | Bec |

Le nom s’écrit **PiVErt**, en Inter variable de graisse 760 avec un espacement de −0,035 em. Les lettres **P**, **V** et **E** apparaissent en émeraude sur fond sombre et en vert forêt sur fond clair. La signature anglaise *Your Proxmox VE network, mapped.* utilise Inter en graisse 460. Pour les petits formats, utilise le symbole seul.

## Régénérer les visuels

Depuis la racine du dépôt, après installation des dépendances, lance `node scripts/brand.mjs`. Le script utilise Chrome et les fichiers locaux du projet. La variable `PVE_MANAGER_BROWSER` permet de choisir un autre navigateur compatible, par exemple `msedge`.
