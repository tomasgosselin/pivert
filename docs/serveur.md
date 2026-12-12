# Pivert en équipe

Le mode personnel reste lié à `127.0.0.1`. Le mode serveur attend une origine HTTPS exacte sans barre finale, un reverse proxy qui termine TLS et un fichier de comptes dans le dossier de données. Le serveur lit ces paramètres au démarrage. Sans origine, Pivert refuse un réglage d’écoute réseau.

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
| editor | Lecture et mise à jour des projets autorisés sans changement de client ou de nœud |
| reader | Consultation et export des projets autorisés. Les modifications de dessin restent en mémoire |

Pour un partage en lecture seule, crée un compte reader limité aux UUID voulus. Une autorisation par client suit le champ client du projet. Elle donne accès aux versions portant ce même client. Un compte sans périmètre et sans rôle admin ne voit aucun projet. Les exportations contiennent des données privées. Les groupes ajoutent des clients ou projets à un compte sans modifier son rôle.

## SSO délégué

Un proxy d’authentification peut se charger d’OpenID Connect, de LDAP ou d’Active Directory et du second facteur. Définis un secret aléatoire `PIVERT_PROXY_TOKEN` de 32 octets minimum dans le processus et sur le proxy. Après authentification, le proxy doit **remplacer** les en-têtes entrants `X-Pivert-User` et `X-Pivert-Proxy` par l’identifiant vérifié et le secret partagé. Bloque toute connexion directe au service en amont. Déclare uniquement les comptes autorisés avec `proxy: true`. La déconnexion de ces comptes se fait auprès du fournisseur. Les connexions LDAP et OIDC sont gérées par le proxy.

```json
{
  "groups": {"belgique": {"clients": ["Atelier"]}},
  "users": [{"name": "marie", "proxy": true, "role": "reader", "groups": ["belgique"]}]
}
```

Les sessions locales expirent au bout de huit heures ou à l’arrêt du processus. Les mots de passe locaux sont dérivés avec scrypt et le second facteur utilise [TOTP](https://www.rfc-editor.org/rfc/rfc6238.html). Limite les tentatives au niveau du proxy. Le journal de 500 événements conserve les authentifications, déconnexions et demandes de modification. Ce journal sert au suivi opérationnel et peut être renouvelé. Pour un archivage de conformité, conserve également les journaux du proxy dans un stockage dédié.
