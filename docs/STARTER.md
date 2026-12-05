# Native ID7 preview starter

The starter uses the exact authored UI-only tree from the corrected 0.1.2 package as its UI base and includes the installation metadata introduced in 0.1.3. It keeps native iDrive screens, dummy in-memory choices, manual launch and the verified package layout. It does not depend on Seats or Comfort and does not request vehicle controls.

From a full clone on Linux or WSL with Python 3.9+ and Git:

```sh
python3 tools/new-preview.py myname_demo "My ID7 Demo" NUD1 ./draft/myname_demo
bash tools/check-packaging.sh ./draft/myname_demo
```

Choose an unused namespaced app ID and unused four-character logging ID. The generator gives the app, tile, string bundle and resource bundle fresh UUIDs and wires the tile UUID into its JS. Keep those identities fixed for updates of that app. The demo starts at 0.1.0 and is not listed in any catalog. Edit your draft, not the saved 0.1.2 package. The checker is scoped to this no-vehicle-controls preview; new permissions or interfaces warrant a separate review.

For Entry Return itself, **don't generate a new identity**. Make changes in `app/` via a pull request and see [Packaging](PACKAGING.md) for the GitHub and phone workflow. BMW App Manager acceptance, actual native rendering and knob behavior still need a parked test. The offline test never runs on the vehicle.
