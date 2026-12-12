# Identité visuelle de Pivert

![Pivert — Your infrastructure, mapped.](banner.png)

Le pic vert porte trois nœuds reliés sur son aile. La bannière reprend leur disposition sur la grille de la cartographie.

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

Le nom s’écrit **Pivert**. Il utilise Inter variable, en graisse 760 avec un espacement de −0,035 em. La signature anglaise *Your infrastructure, mapped.* utilise Inter en graisse 460. Pour les petits formats, utilise le symbole seul.

## Régénérer les visuels

Depuis la racine du dépôt, après installation des dépendances, lance `node scripts/brand.mjs`. Le script utilise Chrome et les fichiers locaux du projet. La variable `PVE_MANAGER_BROWSER` permet de choisir un autre navigateur compatible, par exemple `msedge`.
