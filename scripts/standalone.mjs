// Build a double-clickable offline app. The worker is Vite's inline worker,
// and all shape images are the original project PNGs at their native size.
import { build } from 'vite'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const [projectPath, outputFile] = process.argv.slice(2)
if (!!projectPath !== !!outputFile) throw new Error('Supply both the input project JSON and output HTML paths.')
if (projectPath && (!projectPath.endsWith('.json') || !outputFile.endsWith('.html'))) {
  throw new Error('Expected a .json project and an .html destination.')
}
const destination = outputFile ?? 'BO2 Emblem Studio.html'

const catalog = JSON.parse(await readFile('public/shapes.json', 'utf8'))
await Promise.all(catalog.shapes.map(async meta => {
  const bytes = await readFile('public/shapes/' + meta.file)
  meta.file = 'data:image/png;base64,' + bytes.toString('base64')
}))
const { output } = await build({
  resolve: { alias: projectPath ? { './assets/wolf.json': resolve(projectPath).replaceAll('\\','/') } : {} },
  define: { __EMBEDDED_CATALOG__: JSON.stringify(catalog), __SAVED_PROJECT__: Boolean(projectPath) },
  build: { write:false, modulePreload:false, license:{fileName:'licenses.md'}, rollupOptions:{output:{codeSplitting:false}} },
})
const chunks = output.filter(item=>item.type==='chunk')
const css = output.filter(item=>item.fileName.endsWith('.css')).map(item=>item.source).join('\n')
if (chunks.length !== 1 || !css) throw new Error('Expected a single JS bundle and inline styles')
const code = chunks[0].code.replace(/<\/script/gi,'<\\/script')
const engineLicense = await readFile('src/solver/search/LICENSE','utf8')
const licenses = output.find(item=>item.fileName==='licenses.md')?.source ?? ''
const notices = (engineLicense+'\n'+licenses).replaceAll('--','- -')
const html = (await readFile('index.html','utf8'))
  .replace('</head>',()=>'<!--\n'+notices+'\n-->\n</head>')
  .replace('</head>',()=>'<style>'+css+'</style></head>')
  .replace('<script type="module" src="/src/main.tsx"></script>',()=>'<script type="module">'+code+'</script>')
await writeFile(destination, html, { flag: outputFile ? 'wx' : 'w' })
console.log('Packed '+catalog.shapes.length+' shapes in '+destination)
