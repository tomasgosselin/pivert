# Installation et distribution

## Installation rapide

Sur GitHub, ouvre **Actions → PiVErt**, sélectionne un contrôle réussi de la branche voulue puis télécharge l’artefact de ta plateforme. Les artefacts de CI demandent une session GitHub et expirent. Pour une version publiée, utilise [Releases](https://github.com/tomasgosselin/pivert/releases). Vérifie les empreintes avec `sha256sum -c SHA256SUMS` ou `Get-FileHash` sous Windows. Si le paquet est accompagné d’une attestation GitHub, vérifie-la avec `gh attestation verify FICHIER --repo tomasgosselin/pivert`.

| Cible | Démarrage |
| --- | --- |
| Démo autonome | Ouvre `PiVErt.html`. La démo fonctionne avec les données fictives ou tes imports, sans serveur. |
| Windows x64 | Extrais l’archive dans un dossier privé. Double-clique sur `Start.cmd`. |
| Linux x64 | Extrais le fichier tar.gz, puis exécute `./PiVErt/Start.command`. |
| macOS Apple Silicon | Extrais le tar.gz, puis ouvre `PiVErt/Start.command` dans le terminal. |
| Docker Compose | Suis [le guide du serveur](serveur.md). |

Les portables contiennent Node.js et les dépendances de production. Le navigateur doit être présent sur le poste. Linux et macOS affichent l’adresse à ouvrir. Le serveur local écoute en boucle locale. Si ton système refuse une application non signée par son éditeur, utilise les sources dans un environnement de confiance. L’attestation GitHub vérifie la provenance de l’archive et ne remplace pas la notarisation macOS.

### Passage à la graphie PiVErt

Les nouveaux téléchargements portent le nom **PiVErt**. Les archives antérieures utilisent la graphie **Pivert**. Sur un système sensible à la casse, adapte les noms des fichiers dans tes scripts de téléchargement. Le service `pivert`, le répertoire `~/.pivert`, les variables `PIVERT_*` et les formats d’import restent identiques.

Si tu utilises le fichier HTML autonome, exporte tes projets depuis ton ancien fichier avant de passer au nouveau. Selon le navigateur, le stockage local peut dépendre du chemin exact du fichier. Les exports de projets conservent la version choisie et ne transfèrent pas l’ensemble de l’historique.

## Hébergement dans un LXC Debian ou Ubuntu

1. Prépare un conteneur non privilégié compatible avec le binaire Linux x64. Utilise un compte de service dédié nommé `pivert`. L’hôte Proxmox ne nécessite aucune installation.
2. Extrais l’archive Linux vérifiée dans un dossier temporaire. Installe le contenu du répertoire `PiVErt` dans `/opt/Pivert`. L’unité systemd conserve ce chemin historique, majuscules comprises. Les fichiers applicatifs doivent être lisibles par le service. Conserve les exécutables en lecture seule pour ce compte.
3. Crée `/var/lib/pivert` avec propriétaire `pivert` et permissions 0700. Comme utilisateur `pivert`, lance `PIVERT_DATA_DIR=/var/lib/pivert /opt/Pivert/node /opt/Pivert/scripts/account.mjs manager admin --otp`. Conserve le secret et le mot de passe séparément.
4. Adapte [l’unité systemd](../deploy/pivert.service) à l’origine HTTPS qui sera réellement utilisée. Installe-la dans `/etc/systemd/system`, puis exécute `systemctl daemon-reload` et `systemctl enable --now pivert` dans le conteneur. Utilise un reverse proxy HTTPS dans ce même conteneur pour accéder à la boucle locale. Consulte [le guide du serveur](serveur.md).
5. Contrôle le démarrage avec `systemctl status pivert`. Sauvegarde le dossier privé avant toute mise à niveau.

## Mises à jour et publication

La variable `PIVERT_CHECK_UPDATES=yes` active la vérification au démarrage puis toutes les 24 heures. Seule la dernière version publique de GitHub est consultée. La console signale une version stable plus récente. Aucun paquet n’est installé automatiquement.

La CI compile et teste les sources sur les branches. Un tag distant `vX.Y.Z` correspondant à la version du manifeste déclenche la publication sur GitHub Releases et GHCR après validation des contrôles. Les tags suffixés sont marqués comme préversions. La CI génère les empreintes et signe la provenance des distributions via [GitHub Artifact Attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations). Les tags locaux restent sans effet sur la publication.

Pour publier une démo fictive, active GitHub Pages avec GitHub Actions comme source puis lance manuellement **Démo autonome** sur la branche voulue. Le seul fichier publié est la compilation autonome, sans données locales ni API. Avant de lancer le workflow, vérifie que le site Pages du dépôt est réservé à cette démo.
