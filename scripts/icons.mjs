// Icônes générées depuis les SVG : icon.svg = Thème 1 (par défaut, aussi pour le manifeste),
// icon-t2.svg = Thème 2 (seulement l'icône d'écran d'accueil iPhone, choisie par src/ui/look.ts).
import sharp from 'sharp'
import fs from 'node:fs'
const svg = fs.readFileSync('public/icon.svg')
await sharp(svg).resize(512, 512).png().toFile('public/icon-512.png')
await sharp(svg).resize(192, 192).png().toFile('public/icon-192.png')
await sharp(svg).resize(180, 180).png().toFile('public/apple-touch-icon.png')
await sharp(fs.readFileSync('public/icon-t2.svg')).resize(180, 180).png().toFile('public/apple-touch-icon-t2.png')
console.log('icons ok')
