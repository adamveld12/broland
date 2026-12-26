"""Rebuild the standalone page from the files beside this script. Python 3."""
from base64 import b64encode
from pathlib import Path
p=Path(__file__).resolve().parent
scripts=['window.boatBytes="'+b64encode((p/'Boreal-47-2.glb').read_bytes()).decode()+'"']
scripts.extend((p/name).read_text(encoding='utf8') for name in ['motion.js','boreal.js','demo.js','view.js','dashboard.js'])
(p/'index.html').write_text((p/'page.html').read_text(encoding='utf8').replace('<!--SCRIPTS-->','\n'.join('<script>'+s+'</script>' for s in scripts)),encoding='utf8')
