# Extension Wokra pour Chrome, Edge et Brave

Cette extension Manifest V3 fonctionne sur les offres LinkedIn : pages individuelles (`linkedin.com/jobs/view/*`) et offre sélectionnée dans la recherche, les collections ou les recommandations (`linkedin.com/jobs/…?currentJobId=…`). Elle lit le titre et le descriptif, ainsi que l’entreprise, le lieu et la date de publication lorsqu’ils sont disponibles. Elle calcule les indices dans le navigateur et conserve un historique dans `chrome.storage.local`.

## Installation locale

1. Ouvrir `chrome://extensions`, `edge://extensions` ou `brave://extensions`.
2. Activer le mode développeur.
3. Choisir **Charger l’extension non empaquetée** et sélectionner ce dossier `extension/`.
4. Ouvrir une offre LinkedIn. Le badge Wokra apparaît automatiquement quand l’extension peut lire le descriptif et le rattacher à l’offre ouverte. L’icône permet de relancer l’analyse et de lire le détail des indices.

Le même dossier est compatible avec les trois navigateurs basés sur Chromium. Les icônes sont déjà incluses dans `icons/`. Pour publier l’extension, il faudra fournir une politique de confidentialité, préparer les visuels et suivre les exigences propres à chaque store ; aucun build n’est nécessaire pour l’installation locale.

## Vérifier le projet avec npm

Depuis le dossier `extension/`, avec Node.js 22 ou supérieur :

```sh
npm run check
npm test
npm run package
```

Le `package.json` sert aux vérifications locales, sans dépendances npm à installer.
La commande `package` nécessite Python 3 et génère `../dist/wokra-0.2.0.zip`
directement depuis les sources, sans clé privée ni ancien CRX. Le ZIP peut être
extrait pour une installation locale ou soumis à un store. Deux générations
avec les mêmes sources donnent le même paquet.
Il n’y a pas de commande `npm run dev` ou de serveur Next.js : le site a été
remplacé par cette extension. Pour l’exécuter, suivez l’installation locale
ci-dessus. Après une modification, rechargez l’extension puis l’onglet LinkedIn.
Une erreur npm `ENOENT` sur `package.json` peut indiquer que la commande a été
lancée depuis le dossier parent : placez-vous dans `extension/`.

## Données et permissions

Le script surveille les changements de page sur LinkedIn pour reconnaître une offre
ouverte depuis le fil ou une recherche sans rechargement. Il extrait les données
uniquement sur les pages `/jobs/view/` et sur les pages `/jobs/…` qui indiquent
l’offre ouverte avec `currentJobId`. Il ne fait aucun appel
réseau et ne lit pas les autres sites. Les permissions `storage` et `alarms`
servent au stockage local et au nettoyage périodique ; `activeTab` permet
d’identifier l’onglet à analyser depuis le popup.

Le stockage conserve l’URL canonique sans paramètres ni fragment, le titre,
l’entreprise, le lieu, la date de publication disponible, les indices calculés
et les jours d’observation. Le descriptif lui-même n’est pas conservé : les
extraits cités dans le popup sont calculés à chaque analyse et ne sont jamais stockés.
Les observations sont dédoublonnées par jour UTC, limitées à une fenêtre glissante
de 180 jours et à 500 offres. Le nettoyage s’exécute lors des analyses, au
démarrage du navigateur, à l’installation et toutes les heures lorsque le
navigateur fonctionne. Une expiration peut donc attendre le prochain nettoyage,
notamment si le navigateur est fermé. Les anciennes variantes d’URL sont
regroupées et leurs paramètres supprimés à ce moment-là. L’ancien format ne
conservait que la première et la dernière observation : seuls ces jours connus
sont repris lors de la migration.

Le bouton **Effacer l’historique local** dans les paramètres permet de supprimer
ces données à tout moment. Une analyse ultérieure dans un onglet ouvert peut
créer une nouvelle observation.

Le contenu du descriptif n’est pas envoyé à Wokra. La détection reste heuristique : une absence de signal ne confirme pas qu’une offre est réelle, et un signal ne prouve pas qu’elle est fantôme.

## Interprétation

L’extension affiche « Aucun indice détecté » (offre lue en entier, date comprise, sans indice), « Données insuffisantes » (aucun indice, mais la date de publication n’a pas pu être lue : une offre ancienne ne peut alors pas être repérée), « Points à vérifier » ou « Plusieurs indices à vérifier ». Elle ne marque jamais une annonce comme fausse : une annonce ancienne, une mention de vivier ou un recrutement conditionnel sont des signaux à vérifier, pas une preuve d’intention.

Indices recherchés, regroupés par famille :

- **Durée** : publication de plus de 90 jours, offre observée par Wokra sur plus de 90 jours, offre marquée « Republiée » / « Reposted » par LinkedIn, même offre (titre, entreprise et ville identiques) déjà vue sous un autre identifiant dans l’historique local.
- **Vivier** : constitution d’un vivier ou d’un *talent pool*, recrutement en continu, candidatures spontanées ou opportunités futures.
- **Condition** : recrutement sous réserve d’un contrat, d’un marché ou d’un financement, date de prise de poste à définir.
- **Employeur** : entreprise confidentielle ou offre publiée pour le compte d’un client non nommé.

« Plusieurs indices à vérifier » demande des indices d’au moins deux familles différentes : deux formulations de la même idée ne s’additionnent pas. Les mentions niées (« nous ne recrutons pas en permanence ») et les questions sont ignorées.

Le popup cite, sous chaque indice textuel, la phrase de l’offre qui l’a déclenché, pour juger soi-même d’un éventuel faux positif. Il affiche aussi ce que Wokra a pu lire sur la page (titre, entreprise, descriptif, date) : si l’analyse échoue, cette ligne indique l’élément manquant. Lorsque LinkedIn renomme ses classes (c’est le cas de la nouvelle recherche `/jobs/search-results/`), Wokra cherche le descriptif sous le texte « À propos de l’offre d’emploi » / « About the job », quelle que soit la balise, le titre dans le lien vers l’offre (ou le titre de l’onglet sur `/jobs/view/`), puis l’entreprise, le lieu et la date dans le bloc qui contient à la fois ce titre et ce descriptif.

L’analyse dépend des informations disponibles sur la page LinkedIn. Après une navigation interne, elle peut rester en attente si le descriptif est identique à celui de l’offre précédente et que Wokra ne peut pas confirmer qu’il appartient à la nouvelle offre. Si le badge n’apparaît pas, recharger l’extension depuis la page des extensions, puis l’offre LinkedIn. Les pages de recherche, collections et profils LinkedIn sont hors périmètre.

## Signature et publication

Les clés privées (`*.pem`), CRX et paquets générés sont exclus de Git.
L’ancienne clé versionnée et l’ancien CRX ne doivent plus être utilisés.
Leur retrait des sources ne les efface pas des anciens commits : considérer
cette clé comme exposée. Pour une future distribution CRX, créer une nouvelle
clé dans un emplacement privé hors du dépôt ; cela change l’identité de
l’extension. Une publication existante doit suivre la procédure de remplacement
de clé de son canal de distribution. Le ZIP généré ne nécessite aucune clé.

## Test navigateur optionnel

`node scripts/browser-check.cjs` exécute le parcours dans Chromium avec
un profil temporaire et des pages LinkedIn simulées localement, sans compte
ni requête vers LinkedIn. Il nécessite Playwright et son navigateur Chromium
disponibles dans l’environnement de développement. `WOKRA_CHROMIUM_EXECUTABLE`
permet de choisir un autre exécutable Chromium.

L’extraction a aussi été vérifiée dans Chromium à partir d’une copie du HTML
d’une offre publique LinkedIn. Le parcours avec un compte connecté reste à
vérifier.
