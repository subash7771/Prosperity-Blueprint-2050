const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const requiredFiles = ['index.html', 'public/legacy-site.html', 'src/App.jsx', 'src/LegacyPage.jsx', 'auth.js', 'report.js', 'locations.json', 'locations-LICENSE.txt', 'backend/server.js', 'package.json'];

for (const relativePath of requiredFiles) {
  const absolutePath = path.join(root, relativePath);
  if (!fs.existsSync(absolutePath)) {
    throw new Error(`Missing required file: ${relativePath}`);
  }
}

const districts = JSON.parse(fs.readFileSync(path.join(root, 'locations.json'), 'utf8'));
const units = districts.flatMap(district => district.units);
if (districts.length !== 77 || units.length !== 753 ||
    new Set(districts.map(district => district.id)).size !== 77 ||
    new Set(units.map(unit => unit.id)).size !== 753 ||
    districts.some(district => !district.ne || !district.en || !district.units.length) ||
    units.some(unit => !unit.ne || !unit.en || !unit.typeNe || !unit.typeEn)) {
  throw new Error('The geographic reference must contain 77 distinct districts and 753 distinct local units.');
}

for (const relativePath of ['auth.js', 'report.js', 'backend/server.js']) {
  const source = fs.readFileSync(path.join(root, relativePath), 'utf8');
  new vm.Script(source, { filename: relativePath });
}

const shellHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const legacyHtml = fs.readFileSync(path.join(root, 'public/legacy-site.html'), 'utf8');
const scripts = [...legacyHtml.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
  .map(match => match[1])
  .filter(Boolean);
scripts.forEach((source, index) => {
  new vm.Script(source, { filename: `public/legacy-site.html:inline-script-${index + 1}` });
});

if (!/<meta\s+name=["']viewport["']/i.test(shellHtml)) {
  throw new Error('index.html is missing a viewport meta tag.');
}
if (!/<main\b|<section\b/i.test(legacyHtml)) {
  throw new Error('The legacy website is missing page content landmarks or sections.');
}

console.log(`Checked ${requiredFiles.length} required files and ${scripts.length} inline script(s).`);
