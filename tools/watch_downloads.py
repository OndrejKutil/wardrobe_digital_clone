# Copies JPEG/PNG downloads that appear after start, once their size is stable. Stops after 25 minutes.
import time, shutil
from pathlib import Path
src=Path.home()/'Downloads'; dst=Path(__file__).resolve().parent.parent/'inbox'/'dl'; dst.mkdir(parents=True,exist_ok=True)
seen={p.name for p in src.iterdir()}; size={}; n=0; end=time.time()+1500
print('watching',flush=True)
while time.time()<end:
    for p in src.iterdir():
        try:
            if p.name in seen or not p.is_file(): continue
            s=p.stat().st_size
            if s<200_000 or size.get(p.name)!=s: size[p.name]=s; continue
            seen.add(p.name)
            with p.open('rb') as f: head=f.read(4)
            if head[:2]==b'\xff\xd8' or head==b'\x89PNG':
                n+=1; out=dst/f'{n:02d}_{time.strftime("%H%M%S")}.jpg'; shutil.copyfile(p,out); print(out.name,s,p.name,flush=True)
        except OSError: pass
    time.sleep(.3)
