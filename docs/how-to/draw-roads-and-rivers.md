# Draw roads and rivers

This page shows how to draw a road with a junction, then a river that runs into a lake. All settings are in [Editor](../reference/editor.md) and [Roads](../reference/roads.md).

## Get into position

1. Open the app and fly over fairly flat land. Move with `W`, `A`, `S`, `D`, go up with `Space` and down with `C`, and change speed with the mouse wheel. See [Navigation](../reference/navigation.md).
2. Rise to a few hundred metres and look down.
3. Press `V`, or click **Edit world (V)**. The panel **World editor** opens. Drag with the right mouse button to turn the view.

## Draw a road

1. Open the **Roads** tab.
2. **Preset** reads **Two-lane**. To use another, choose it from the list. If you open the list and change nothing, click on the panel's empty space afterwards, or the list takes the next key.
3. Press `T`. **Tool** changes to **Road**.
4. Click three or four points on the ground, several hundred metres apart in all.
5. Press `Enter`, or double-click at the last point.

The road appears, and the land is cut and filled under it.

![A new road crossing the land](../images/road-surface.webp)

*A finished two-lane road.*

## Add a junction

1. Press `T` again.
2. Click on open ground to one side of the first road.
3. Click on the middle of the first road, so that the new road meets it at about a right angle.
4. Press `Enter`.

The first road is split and the three arms share a junction. The side road gets a stop line.

![A finished junction between two roads](../images/road-junction.webp)

*A three-way junction.*

To continue from the end of a road, click its square end node as your first point and draw on. To end on another road's end, click its square node: that finishes the new road at once.

## Adjust the road

1. Press `Esc` for Select, then click a road. Each section between junctions is selected on its own.
2. Drag the square and round points to move them. Drag green handles to bend the curve; hold `Alt` to move one handle alone.
3. Double-click the line to add a point. `Delete` removes the selected point, `Shift+Delete` the section.
4. In the panel, change **Surface**, lanes or **Guardrails** (**None**, **At drops**, **Both sides**).

Undo with `Ctrl+Z` or `⌘Z`.

## Draw a lake

1. Fly to a shallow hollow or a flat area with higher ground nearby.
2. Open the **Features** tab and press `L`.
3. Click around the lake's shore, at least three points.
4. Click the first point again, or press `Enter`.

![A lake outline being edited](../images/editor-lake.webp)

*A lake and its outline.*

The water settles at a level taken from the lower part of its shore.

## Draw a river into the lake

1. Press `R`.
2. Click the source first, on higher ground than the lake.
3. Click a few points downhill. Upstream first: the river flows from the first point to the last.
4. Click the last point inside the lake.
5. Press `Enter`.

![A river running into a lake](../images/river-course.webp)

*A river runs downhill to its end.*

The river comes down to the lake's level before the shore. If parts of the river are missing, the land there rises more than its cut can follow: select the river and drag the points onto lower ground. **Width** and **Bank width** in the panel change it.

To join a tributary to another river, click that river's square end node as your last point.

## Keep your work

The world is saved in the browser. To keep a copy, see [Save and share a world](save-and-share-a-world.md).

## Notes

- A road drawn across a river, a lake or a deep dip gets a bridge; a small stream is forded. Change **Bridges** in the panel to **Always** or **Never**. See [Bridges](../reference/roads.md#bridges).
- Roads join where they cross or end on one another, when you finish drawing and when you release a drag.
