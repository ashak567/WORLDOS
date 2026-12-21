# A320 cabin preview

Open /cabin.html from the WORLDOS header. Vite serves the page separately from Cesium.
The video uses the Blender cinematic render. The cabin is an illustrative custom layout,
not an airline inventory. The Blender source is assets/blender/a320-cinematic/A320-216-Seats.blend.
Rebuild the WebGL buffers with Blender in background mode using that file and -P scripts/export_cabin.py.
Keep the GPLv2 notices under frontend/public/models/aircraft with the derivative.
The 28 byte little-endian vertex records contain position, normal and surface flag,
RGBA and tablet UVs. The seat mesh is instanced at positions from layout.json.

Run the frontend on 127.0.0.1:5179 and node scripts/test-cabin.mjs from frontend.
The test intercepts sandbox calls with fixtures. Run python -m unittest discover -s tests -p test_cabin.py from backend.
Set DUFFEL_ACCESS_TOKEN in the FastAPI process only. The endpoints reject live tokens.
Use a private sandbox only. Restrict access before exposing a configured test account.
The limiter and duplicate guard are local to one worker. No live checkout, ticketing,
or payment verification is implemented. Test orders use a fixed fictional adult.
Only compatible seat numbers from one direct segment appear. An aircraft name or
matching designator does not verify the actual operator cabin configuration.
