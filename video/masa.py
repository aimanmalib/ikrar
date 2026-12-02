"""Times the film from the voice: each line starts GAP s after the previous ends; each scene spans its line. Writes
filem.json `suara` (start of each line), `tempoh`, and `teks` t_<id>/d_<id> (scene start and length) for index.tmpl."""
import json, subprocess
GAP, LEAD, TAIL = 0.45, 0.3, 1.6
order = [b['id'] for b in json.load(open('skrip.json'))['baris']]
f = json.load(open('filem.json'))
t = LEAD; suara = []; spans = {}
for i in order:
    d = float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f'work/suara/{i}.mp3']))
    suara.append({'id': i, 'mula': round(t, 2)}); spans[i] = (t, d); t += d + GAP
tempoh = round(t - GAP + TAIL, 1)
f['suara'] = suara; f['tempoh'] = tempoh
for k in list(f['teks']):
    if k.startswith(('t_', 'd_')): del f['teks'][k]
for n, i in enumerate(order):
    s = 0 if n == 0 else round(spans[i][0] - 0.1, 2)
    e = tempoh if n == len(order) - 1 else round(spans[order[n + 1]][0] - 0.1, 2)
    f['teks'][f't_{i}'] = str(s); f['teks'][f'd_{i}'] = str(round(e - s, 2))
json.dump(f, open('filem.json', 'w'), indent=1, ensure_ascii=False); open('filem.json', 'a').write('\n')
print('tempoh', tempoh, {i: f['teks'][f't_{i}'] for i in order})
