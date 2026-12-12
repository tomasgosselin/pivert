# PiVErt en équipe

Le mode personnel reste lié à `127.0.0.1`. Ouvre le lien privé du lanceur pour autoriser le navigateur à utiliser l’API locale. Un redémarrage invalide le lien et le cookie de session. Le mode serveur attend une origine HTTPS exacte sans barre finale, un reverse proxy qui termine TLS et un fichier de comptes dans le dossier de données. Le serveur lit ces paramètres au démarrage. Sans origine, PiVErt refuse un réglage d’écoute réseau.

## Mise à jour de la bibliothèque

Arrête les instances de PiVErt qui utilisent le même dossier de données. Avant la première ouverture avec cette version, conserve une copie protégée du dossier ou utilise la [commande de sauvegarde](integrations.md). Le premier accès à la bibliothèque migre automatiquement son schéma SQLite en version 3. Les révisions sont conservées. Pour revenir à une ancienne version du logiciel, restaure la sauvegarde correspondante dans un dossier séparé.

Mets à jour le serveur et l’interface ensemble puis recharge les onglets ouverts. Les anciens clients ignorent les affectations en attente et utilisent un autre format d’aperçu IA. Vérifie les profils, les canaux de notification et les jetons avant le redémarrage.

| Variable facultative | Longueur minimale |
| --- | ---: |
| `PIVERT_PROXY_TOKEN` | 32 caractères |
| `PIVERT_API_TOKEN` | 32 caractères |
| `PIVERT_METRICS_TOKEN` | 24 caractères |

Utilise des valeurs aléatoires distinctes en ASCII imprimable sans espace. Une valeur configurée vide, trop courte ou hors de ce jeu de caractères bloque le démarrage. Supprime les variables inutilisées. Le jeton du proxy concerne le mode équipe.

## Installation Docker Compose

Depuis le dépôt, avec Docker Compose, prépare une origine et crée le premier compte sur une console privée. Le mot de passe aléatoire et le secret TOTP sont affichés une seule fois. Range-les dans des emplacements distincts. Aucune valeur par défaut n’est fournie.

```sh
export PIVERT_ORIGIN=https://pivert.example.net
docker compose build
docker compose run --rm pivert node scripts/account.mjs manager admin --otp
docker compose up -d
```

Le volume nommé conserve `/data`. Le port est publié sur la boucle locale de la machine Docker. Route le nom choisi vers `127.0.0.1:4310` en maintenant l’en-tête Host public. Restreins l’accès direct au conteneur. Pour Caddy sur la même machine, un exemple minimal suit.

```caddyfile
pivert.example.net {
    reverse_proxy 127.0.0.1:4310
}
```

Sous Node, utilise les mêmes variables et `node scripts/account.mjs manager admin --otp` avant `pnpm start`. Le serveur écoute en boucle locale par défaut. Réserve `PIVERT_LISTEN=0.0.0.0` à un réseau privé contrôlé. Les secrets des connecteurs doivent être fournis séparément au processus. Le serveur en équipe désactive les accès SSH et ChatGPT personnels.

## Comptes et périmètres

Arrête l’application avant une modification de `users.json`. Le script ajoute des comptes, refuse un nom existant et accepte plusieurs options `--client=Atelier` et `--project=UUID`. Relance le serveur après chaque changement. Pour révoquer un compte, retire son entrée et redémarre le service. Conserve une copie protégée des fichiers de données.

| Rôle | Droits |
| --- | --- |
| admin | Tous les projets, ajout, suppression, profils, synchronisation et journal |
| editor | Lecture et mise à jour des projets autorisés sans changement de client, de nœud ou de durée de conservation |
| reader | Consultation et export des projets autorisés. Les modifications de dessin restent en mémoire |

Pour un partage en lecture seule, crée un compte reader limité aux UUID voulus. Une autorisation par client suit le champ client du projet. Elle donne accès aux versions portant ce même client. Un compte sans périmètre et sans rôle admin ne voit aucun projet. Les exportations contiennent des données privées. Les groupes ajoutent des clients ou projets à un compte sans modifier son rôle.

### Données d’un cluster partagé

Les lecteurs et éditeurs voient le relevé, les métadonnées du projet dont le libellé de cluster, les adresses, la version du nœud, son nombre de mises à jour et les tests de restauration déclarés. Le serveur masque la topologie globale, les routeurs collectés, les comptes et ACL, les modèles, les tâches de sauvegarde et tout l’historique PBS. Les identifiants des invités d’un relevé modifiable ne suffisent pas à établir les droits sur un espace PBS partagé.

Cette règle s’applique aussi aux versions antérieures, aux exports de ces comptes, aux données de l’API v1 et aux synthèses périodiques. Un éditeur conserve les champs masqués et le réglage de revue des comptes. Un administrateur garde la vue complète. Vérifie le contenu des exports administrateur et des copies déjà diffusées avant de les partager.

Après un transfert, vérifie les accès accordés par UUID, les jetons et les destinataires. Un droit explicite par UUID couvre aussi les révisions antérieures de ce projet. Une synchronisation ne peut pas substituer un client de profil différent du client enregistré.

## LDAP et Active Directory sur TLS

Définis `PIVERT_LDAP_URL=ldaps://annuaire.example.net:636` dans le service. L’hôte doit présenter un certificat de confiance dont le nom correspond à l’URL. Au besoin, configure `NODE_EXTRA_CA_CERTS` avec une autorité privée maîtrisée avant de démarrer Node. Le connecteur [ldapts](https://github.com/ldapts/ldapts) ne propose ni LDAP en clair, ni recherche anonyme. Ajoute dans `users.json` un compte par personne. Le champ `ldap` est le nom complet de l’entrée de l’annuaire, défini par l’administrateur. Pour Active Directory, renseigne le DN exact fourni par l’annuaire.

```json
{"name":"marie","role":"reader","clients":["Atelier"],"ldap":"CN=Marie,OU=Staff,DC=example,DC=net"}
```

Dans PiVErt, Marie saisit `marie` et son mot de passe d’annuaire. Un bind individuel est tenté sur une connexion courte. La fermeture est demandée même en cas d’échec. La désactivation d’un compte dans l’annuaire interdit une nouvelle connexion mais ne révoque pas une session PiVErt existante. Redémarre le service pour invalider toutes les sessions. Les groupes et périmètres dans PiVErt sont explicitement définis dans `users.json`.

## Connexion unique OpenID Connect

Crée un client confidentiel dédié, avec le flux [Authorization Code](https://openid.net/specs/openid-connect-core-1_0.html#CodeFlowAuth) et PKCE S256. Enregistre uniquement `https://pivert.example.net/api/session/oidc/callback` en remplaçant l’origine par celle de ton service. Active le second facteur chez le fournisseur. Passe au serveur les variables `PIVERT_OIDC_ISSUER`, `PIVERT_OIDC_CLIENT_ID` et `PIVERT_OIDC_SECRET` depuis la configuration privée du service. Le fournisseur doit prendre en charge la découverte, `client_secret_basic`, les jetons RS256 et une audience unique correspondant à ce client.

```json
{"name":"noa","role":"editor","clients":["Atelier"],"oidc":{"issuer":"https://id.example.net/realms/equipe","sub":"identifiant-stable-du-compte"}}
```

Associe chaque compte à la paire exacte `iss` et `sub` du fournisseur pour ce client. Un utilisateur inconnu est refusé. Le bouton **Connexion unique** apparaît si au moins un compte utilise ce mode. La validation de la signature, de l’émetteur, de l’audience, de l’état et du nonce s’appuie sur [openid-client](https://github.com/panva/openid-client). Chaque tentative dure cinq minutes au maximum. PiVErt ne conserve aucun jeton du fournisseur. La déconnexion ferme la session PiVErt. Sur un poste partagé, déconnecte-toi aussi du fournisseur. Évite la journalisation des paramètres de l’URL de retour dans le proxy.

Une seule méthode de connexion est admise par compte. Pour Docker Compose, déclare les variables nécessaires dans une surcharge privée du service. Conserve un compte local de secours avec TOTP et vérifie d’abord les connexions avec un rôle de lecture. Les essais automatisés utilisent un annuaire simulé et un fournisseur OIDC simulé avec des signatures de test.

## SSO délégué

Un proxy d’authentification peut se charger d’OpenID Connect, de LDAP ou d’Active Directory et du second facteur. Définis un secret aléatoire `PIVERT_PROXY_TOKEN` de 32 octets minimum dans le processus et sur le proxy. Après authentification, le proxy doit **remplacer** les en-têtes entrants `X-Pivert-User` et `X-Pivert-Proxy` par l’identifiant vérifié et le secret partagé. Bloque toute connexion directe au service en amont. Déclare uniquement les comptes autorisés avec `proxy: true`. La déconnexion de ces comptes se fait auprès du fournisseur. Les connexions LDAP et OIDC sont gérées par le proxy.

```json
{
  "groups": {"belgique": {"clients": ["Atelier"]}},
  "users": [{"name": "marie", "proxy": true, "role": "reader", "groups": ["belgique"]}]
}
```

Les sessions locales expirent au bout de huit heures ou à l’arrêt du processus. Lors des dix dernières minutes, PiVErt affiche un rappel pour enregistrer la carte. À la fin de la session, PiVErt ferme la carte pour protéger les données du compte. Une modification non enregistrée est perdue. Un redémarrage imprévu ne laisse pas de préavis.

Les mots de passe locaux sont dérivés avec scrypt et le second facteur utilise [TOTP](https://www.rfc-editor.org/rfc/rfc6238.html). Limite les tentatives au niveau du proxy. Le journal de 500 événements conserve les authentifications, déconnexions et demandes de modification. Ce journal sert au suivi opérationnel et peut être renouvelé. Pour un archivage de conformité, conserve également les journaux du proxy dans un stockage dédié.
