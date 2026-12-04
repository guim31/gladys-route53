# DNS dynamique Route 53

Gardez les enregistrements A (et AAAA si vous le souhaitez) d'une zone hébergée
chez [Amazon Route 53](https://aws.amazon.com/fr/route53/) pointés sur
l'adresse publique de votre maison : `exemple.fr`, `maison.exemple.fr`,
`*.exemple.fr`… Gladys lit régulièrement l'adresse publique et met Route 53 à
jour dès qu'elle change. Cette intégration est **pour Amazon Route 53
uniquement** : pour un autre fournisseur de DNS dynamique, cherchez son
intégration dans le store.

> **Développée sans le matériel : vos retours sont bienvenus.** Cette
> intégration a été testée contre [moto](https://github.com/getmoto/moto), un
> émulateur d'AWS (zone, enregistrements, clé refusée, permission manquante,
> zone inconnue), mais ni contre un vrai compte AWS ni sur une installation
> réelle de Gladys. Si quelque chose ne marche pas comme décrit, dites-le sur
> le [forum Gladys](https://community.gladysassistant.com) ou dans les
> [issues](https://github.com/guim31/gladys-route53/issues).

## Ce qu'il faut

- Gladys Assistant 5.1.0 ou plus récent, avec un accès à Internet.
- Un compte AWS avec une **zone hébergée publique** dans Route 53 (le domaine
  peut être enregistré n'importe où, du moment qu'il utilise les serveurs de
  noms de Route 53).
- Un **utilisateur IAM** limité à cette zone, et une **clé d'accès** pour lui
  (ci-dessous). N'utilisez jamais les clés du compte racine.

## Mise en place

1. Dans la console AWS, ouvrez **IAM**, puis **Users**, et créez un utilisateur
   (sans accès à la console). Attachez-lui la politique ci-dessous en politique
   en ligne, avec l'ID de votre zone hébergée.
2. Dans l'onglet **Security credentials** de l'utilisateur, créez une **clé
   d'accès** (cas d'usage : « Application running outside AWS »). Copiez l'ID
   de clé d'accès et la clé d'accès secrète : le secret ne s'affiche qu'une
   fois.
3. Dans la console Route 53, **Hosted zones**, copiez l'**ID de la zone
   hébergée** (« Hosted zone ID »), comme `Z0123456789ABCDEFGHIJ`.
4. Dans Gladys, ouvrez **Intégrations**, puis cette intégration, puis
   **Configuration**, et remplissez :
   - **ID de clé d'accès** et **Clé d'accès secrète** : la clé de l'étape 2.
   - **ID de zone hébergée** : l'ID de l'étape 3.
   - **Noms à mettre à jour** : les noms complets, séparés par des virgules,
     comme `exemple.fr, maison.exemple.fr`. Jusqu'à 8. Un enregistrement absent
     est créé.
   - **TTL (secondes)** : 300 par défaut ; 60 rend un changement visible plus
     vite.
   - **Mettre à jour les enregistrements A (IPv4)** : activé par défaut.
   - **Mettre à jour les enregistrements AAAA (IPv6)** : désactivé par défaut.
     À activer seulement si le réseau Docker de Gladys sort sur Internet en
     IPv6.
   - **Contrôle de l'adresse publique** : fréquence de lecture de l'adresse
     publique, 5 minutes par défaut. Route 53 n'est appelé que lorsqu'un
     enregistrement doit changer.
   - **Langue des textes de l'intégration** : la langue des noms de
     fonctionnalités et des résultats.
5. Enregistrez. L'état de connexion indique ce qui manque ou ce qu'AWS a
   refusé.
6. Dans l'onglet **Découverte**, ajoutez les appareils à suivre.

### Politique IAM

La plus petite politique qui fonctionne : lire la zone et ses enregistrements,
et seulement faire des UPSERT d'enregistrements A et AAAA. Remplacez
`Z0123456789ABCDEFGHIJ` par l'ID de votre zone hébergée.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["route53:GetHostedZone", "route53:ListResourceRecordSets"],
      "Resource": "arn:aws:route53:::hostedzone/Z0123456789ABCDEFGHIJ"
    },
    {
      "Effect": "Allow",
      "Action": "route53:ChangeResourceRecordSets",
      "Resource": "arn:aws:route53:::hostedzone/Z0123456789ABCDEFGHIJ",
      "Condition": {
        "ForAllValues:StringEquals": {
          "route53:ChangeResourceRecordSetsRecordTypes": ["A", "AAAA"],
          "route53:ChangeResourceRecordSetsActions": ["UPSERT"]
        }
      }
    }
  ]
}
```

Pour limiter aussi les noms, ajoutez
`"route53:ChangeResourceRecordSetsNormalizedRecordNames": ["maison.exemple.fr"]`
à la condition. Un joker s'y écrit `\052`, en JSON `"\\052.exemple.fr"`.

## Appareils

- **Un appareil par nom** (« maison.exemple.fr (Route 53) »), avec des textes :
  - **Adresse IPv4 (A)** et **Adresse IPv6 (AAAA)** : la valeur en place chez
    Route 53 (seulement les familles activées).
  - **Dernier résultat** : `À jour`, `En attente`, ou la dernière erreur (clé
    d'accès refusée, permission refusée, zone hébergée introuvable, nom hors de
    la zone…).
  - **Dernière mise à jour** : quand l'enregistrement a été vérifié ou modifié
    pour la dernière fois.
- **Adresse publique (Route 53)** : l'**IPv4 publique** et/ou l'**IPv6
  publique** de la maison.

Avant de modifier quoi que ce soit, l'intégration lit les enregistrements du
nom et n'envoie que ce qui diffère (une modification groupée par nom, A et AAAA
ensemble). Elle n'appelle Route 53 que si l'adresse publique diffère de celle
en place, si un nom, la clé, la zone ou le TTL change, une fois par jour pour
vérifier que personne n'a modifié l'enregistrement à la main, ou à la demande.
Ce que Route 53 contient est conservé : un redémarrage de Gladys n'envoie rien.
Une mise à jour échouée est retentée après 2, 4, 8… minutes (une heure au
plus) ; une clé refusée, une permission manquante ou une zone inconnue
attendent une nouvelle adresse ou une nouvelle configuration.

## Tableau de bord

Le widget **DNS dynamique Route 53** affiche l'adresse publique, une ligne par
nom (son adresse s'il est à jour, l'erreur sinon), l'heure du dernier contrôle
et un bouton **Mettre à jour**. Ses réglages masquent l'adresse publique
(**Afficher l'adresse publique**) et le bouton
(**Afficher le bouton Mettre à jour**).

## Scènes

### Déclencheurs

- **Route 53 : adresse publique changée** : l'adresse IPv4 ou IPv6 publique de
  la maison a changé. Filtre : **Adresse** (IPv4 ou IPv6). Variables :
  **Famille d'adresse**, **Nouvelle adresse**, **Adresse précédente**.
- **Route 53 : enregistrement mis à jour** : Route 53 a modifié les enregistrements
  d'un nom (nouvelle adresse, ou TTL corrigé). Filtre : **Nom**. Variables : **Nom**, **Adresse IPv4**,
  **Adresse IPv6**.
- **Route 53 : mise à jour échouée** : un nom n'a pas pu être mis à jour, une
  fois par erreur et pas à chaque essai. Filtres : **Nom**, **Raison**.
  Variables : **Nom**, **Raison**, **Réponse de Route 53**.

### Actions

- **Route 53 : mettre à jour maintenant** : lit et corrige chaque
  enregistrement. Échoue si un nom n'a pas pu être mis à jour. Sorties :
  **Noms à jour**, **IPv4 publique**, **IPv6 publique**.

L'action **Mettre à jour maintenant** de l'écran Configuration fait la même
chose, au plus une fois par minute.

### Idées de scènes

- Recevoir un message quand l'adresse publique de la maison change.
- Recevoir un message quand une mise à jour échoue avec la raison
  **Permission refusée**.

## Dépannage

- **« AWS refuse la clé d'accès »** : vérifiez l'ID de clé d'accès et le secret
  (créez une nouvelle clé si le secret est perdu), et que la clé est active.
- **« Il manque une permission sur la zone à l'utilisateur IAM »** : attachez la
  politique ci-dessus, avec le bon ID de zone hébergée.
- **« Route 53 ne trouve pas la zone hébergée »** : recopiez l'ID de la zone
  hébergée depuis la console Route 53.
- **« Un nom n'appartient pas à la zone hébergée »** : un nom doit se terminer
  par le nom de la zone.
- **« Un nom a un enregistrement alias ou à routage »** : l'intégration ne
  remplace jamais un alias (CloudFront, répartiteur de charge…) ni un
  enregistrement pondéré, de latence ou de basculement. Utilisez un autre nom.
- **« Route 53 a refusé une modification »** : souvent un CNAME déjà présent
  sur le nom. Les logs donnent la réponse de Route 53.
- Une fois le problème corrigé chez AWS, enregistrez à nouveau la
  configuration ou utilisez **Mettre à jour** : un nom refusé n'est pas retenté
  avant.
- **« L'IPv6 publique ne peut pas être lue »** : le réseau Docker de Gladys n'a
  pas d'IPv6. Désactivez **Mettre à jour les enregistrements AAAA (IPv6)**.
- Pour le détail, démarrez l'intégration avec la variable d'environnement
  `LOG_LEVEL=debug`. Le secret et la clé d'accès n'apparaissent jamais dans les
  logs.

## Limites

- Amazon Route 53 seulement, une zone hébergée par installation, 8 noms au
  plus.
- Les appels à l'API Route 53 sont gratuits, et bien en dessous de la limite
  AWS de 5 requêtes par seconde ; la zone hébergée elle-même est facturée par
  AWS (environ 0,50 USD par mois).
- L'adresse publique est lue sur trois services Internet (ipify, icanhazip,
  ident.me) ; deux doivent être d'accord avant de déplacer un enregistrement :
  une réponse fausse ne change jamais votre DNS.
- L'IPv6 demande de l'IPv6 dans le réseau Docker de Gladys, ce qui est rare.
- Derrière un CGNAT (certaines box 4G et fibre), l'adresse publique est
  partagée et le DNS dynamique ne peut pas joindre votre maison.
- Non affilié à Amazon Web Services. Amazon Route 53 est une marque
  d'Amazon.com, Inc. ou de ses filiales.
