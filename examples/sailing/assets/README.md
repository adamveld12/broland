# Boréal 47.2 · Broland v3

Open **index.html** locally in a WebGL browser. It includes the model and synthetic wind and waves. The full guide is in [INTEGRATION.md](INTEGRATION.md).

1. Select **Propeller** and increase Engine from zero. Watch engine and propeller RPM under Helm.
2. Select **Turbine** and adjust wind speed and direction in Conditions. Watch the orange blade tips, estimated watts, RPM and watt-hours.
3. Select **Cockpit**, then move Rudder. Select **Rudder** for the blade below the waterline.
4. Select **Deck** and change Mainsheet and Genoa sheet. Change the wind from 305° to 55° to tack.
5. Select **Interior** to remove the deck. Drag to orbit and zoom into the galley or berths.

The GLB is a rest-pose asset. The included JavaScript drives articulation. Keep motion.js, boreal.js, the GLB and the scene adapter on the same version. Use the dashboard or the headless example as the single driver. This package does not include Broland or a separate Three.js distribution.
