# Grand People's Study House

Tier 2 · library · Pyongyang, KP (Asia) · 인민대학습당

## Location and orientation
- Centre: 39.0206, 125.7491, at the head of Kim Il Sung Square, facing east across the Taedong to the Juche Tower.

## Look
- A white modern block (about 60 m tall at its centre) under 34 traditional green-tiled Korean hip-and-gable roofs in stepped tiers.

## Model notes (tools/landmarks/models/grand_peoples_study_house.mjs)
- Walls, rings and roof boxes generated from the OSM building:parts (out/landmarks/ref/grand_peoples_study_house.json).
- OSM rings come in both windings: normalise each against rect()'s area sign (fix()), otherwise half the walls face inward and vanish.
- One curvedHipRoof per roof part (nEave 4, nSlope 3); the first version at 14.6k triangles was too heavy, now about 6.6k near.
- The facade texture had to be lightened: the first version read as grey concrete instead of white stone.
