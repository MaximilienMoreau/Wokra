# Wokra

Wokra est une extension Manifest V3 pour Chrome, Edge et Brave. Elle analyse localement les offres individuelles sur LinkedIn uniquement, afin de repérer des indices d’une éventuelle annonce fantôme.

## Installer l’extension en local

1. Ouvrir `chrome://extensions`, `edge://extensions` ou `brave://extensions`.
2. Activer le mode développeur.
3. Cliquer sur **Charger l’extension non empaquetée**.
4. Sélectionner le dossier [`extension/`](extension/).

L’extension lit le titre et le descriptif de l’offre, ainsi que l’entreprise, le lieu et la date de publication lorsqu’ils sont disponibles. Elle conserve localement les métadonnées, les indices et les jours d’observation. Le descriptif est analysé dans le navigateur, sans être stocké ni envoyé à un serveur Wokra. Les résultats indiquent des points à vérifier et ne prouvent pas qu’une annonce est fausse.

Sur les pages `/jobs/view/` et dans la recherche ou les recommandations (`?currentJobId=`), le badge apparaît automatiquement quand Wokra peut lire le descriptif et le rattacher à l’offre ouverte. L’icône de l’extension ouvre le détail et relance l’analyse. Aucun build n’est nécessaire pour l’installation locale.

Voir [extension/README.md](extension/README.md) pour le fonctionnement et les limites.

Depuis `extension/`, lancer `npm run check`, `npm test` et `npm run package`
pour vérifier les sources et générer le ZIP de distribution dans `dist/`
(Python 3 nécessaire pour le paquet). Les clés privées et CRX ne sont plus
versionnés ; voir les précautions de signature dans la documentation de l’extension.
