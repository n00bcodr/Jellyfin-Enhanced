# Award logos: where they come from

The files in `award-logos/` are shipped inside the plugin for the Awards feature. They only identify an award;
the names, statuettes and logos are trademarks of the organisations that give the awards.

The plugin used to load eleven of them from Wikimedia Commons at run time (`CdnAssetService`, before commit
`c0cd6552`). That code names the Commons file of each:

| File | Wikimedia Commons file | Author and licence |
|---|---|---|
| `bafta.svg` | [BAFTA award icon gold silhouette.svg](https://commons.wikimedia.org/wiki/File:BAFTA_award_icon_gold_silhouette.svg) | not checked yet |
| `cannes.svg` | [Palme d'Or gold silhouette.svg](https://commons.wikimedia.org/wiki/File:Palme_d%27Or_gold_silhouette.svg) | not checked yet |
| `critics-choice.svg` | [Critics Choice Association horizontal logo.svg](https://commons.wikimedia.org/wiki/File:Critics_Choice_Association_horizontal_logo.svg) | not checked yet |
| `emmy.svg` | [Emmy gold silhouette.svg](https://commons.wikimedia.org/wiki/File:Emmy_gold_silhouette.svg) | not checked yet |
| `golden-globe.svg` | [Golden Globe icon (gold).svg](https://commons.wikimedia.org/wiki/File:Golden_Globe_icon_(gold).svg) | not checked yet |
| `kids-choice.png` | [Kids' Choice Awards 2017 Logo.png](https://commons.wikimedia.org/wiki/File:Kids%27_Choice_Awards_2017_Logo.png) | not checked yet |
| `national-board-of-review.png` | [The National Board of Review Logo.png](https://commons.wikimedia.org/wiki/File:The_National_Board_of_Review_Logo.png) | not checked yet |
| `oscar.svg` | [Oscar gold silhouette.svg](https://commons.wikimedia.org/wiki/File:Oscar_gold_silhouette.svg) | not checked yet |
| `sag.svg` | [The Actor Statuette gold silhouette.svg](https://commons.wikimedia.org/wiki/File:The_Actor_Statuette_gold_silhouette.svg) | not checked yet |
| `saturn.svg` | [Saturn Award Silhouette.svg](https://commons.wikimedia.org/wiki/File:Saturn_Award_Silhouette.svg) | not checked yet |
| `toronto-critics.svg` | [Toronto Film Critics Association logo.svg](https://commons.wikimedia.org/wiki/File:Toronto_Film_Critics_Association_logo.svg) | not checked yet |

`oscar.png` and `emmy.png` (added in `2e0f9251` for the native poster tags) show the same artwork as `oscar.svg` and
`emmy.svg` at a height of 128 pixels. No record says how they were made; what holds for the SVG is taken to hold for them.

"Not checked yet" means that nobody has read the author and the licence on the file's Commons page. Before a release,
fill them in from there and add the credit the licence asks for, or replace a logo whose terms do not allow shipping it.
