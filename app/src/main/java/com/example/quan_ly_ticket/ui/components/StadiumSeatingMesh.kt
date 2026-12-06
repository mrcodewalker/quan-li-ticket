package com.example.quan_ly_ticket.ui.components

import kotlin.math.PI
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.sin

internal data class StadiumSeatPose(
    val seat: StadiumSeat,
    val x: Float,
    val y: Float,
    val z: Float,
    val width: Float,
    val angle: Float
)

private const val FLOOR_RADIUS = 6.40f
private const val AISLE_HALF_WIDTH = 0.28f
private const val QUADRANT_ANGLE = PI / 2
private const val SECTOR_SEGMENTS = 22
private const val BOWL_RADIUS = 6.32f

private data class TierRow(val innerRadius: Float, val outerRadius: Float, val height: Float) {
    val centerRadius: Float get() = (innerRadius + outerRadius) / 2f
}

private data class SeatingZone(val code: String, val band: Int, val accent: Int, val quadrants: IntRange, val stride: Int = 1)

private val tierBands = listOf(
    listOf(TierRow(2.08f, 2.50f, 0.14f), TierRow(2.50f, 2.92f, 0.28f)),
    listOf(TierRow(2.92f, 3.35f, 0.44f), TierRow(3.35f, 3.78f, 0.59f)),
    listOf(TierRow(3.84f, 4.30f, 0.75f), TierRow(4.30f, 4.76f, 0.90f)),
    listOf(TierRow(4.80f, 5.21f, 1.05f), TierRow(5.21f, 5.62f, 1.20f)),
    listOf(TierRow(5.64f, 5.98f, 1.35f), TierRow(5.98f, BOWL_RADIUS, 1.50f))
)

private val seatingZones = listOf(
    SeatingZone("STAGE-V", 0, 0x53BADA, 0..3),
    SeatingZone("VIP-A", 2, 0xA69AF0, 0..2, stride = 2),
    SeatingZone("VIP-B", 2, 0xD590BF, 1..3, stride = 2),
    SeatingZone("PLATINUM", 3, 0xE3B576, 0..3),
    SeatingZone("FANZONE", 1, 0x66C9AE, 0..3),
    SeatingZone("PREM-S", 4, 0x92A9D2, 0..3)
)

internal fun buildStadiumArenaFloor(): FloatArray = MeshBuilder().apply {
    addCylinder(FLOOR_RADIUS, -0.34f, 0.34f, rgb(0x151F35))
    addCylinder(FLOOR_RADIUS + 0.02f, -0.27f, 0.06f, rgb(0x2B4162))

    for (quadrant in 0..3) {
        // The strip around the floor breaks at each radial access aisle.
        addSectorSurface(1.99f, 2.027f, 0.010f, quadrant, rgb(0x285168))
        addSectorSurface(2.033f, 2.047f, 0.010f, quadrant, rgb(0x4BA4B9))
        val wall = rgb(0x1C2A43)
        addSectorFace(BOWL_RADIUS, 0f, 0.31f, quadrant, wall)
        addSectorFace(BOWL_RADIUS, 0.31f, 0.35f, quadrant, rgb(0x334A6A))
        addSectorFace(BOWL_RADIUS, 0.35f, 1.21f, quadrant, wall)
        addSectorFace(BOWL_RADIUS, 1.21f, 1.23f, quadrant, rgb(0x597695))
        addSectorFace(BOWL_RADIUS, 1.23f, tierBands.last().first().height, quadrant, wall)
        addSectorSurface(BOWL_RADIUS, 6.38f, 0.008f, quadrant, rgb(0x48617D))
        addAisle(quadrant * QUADRANT_ANGLE)
    }
}.toFloatArray()

private fun MeshBuilder.addAisle(azimuth: Double) {
    val orientation = (QUADRANT_ANGLE - azimuth).toFloat()
    val floorDirectionX = cos(azimuth).toFloat()
    val floorDirectionZ = sin(azimuth).toFloat()
    addBox(2.03f * floorDirectionX, 0.002f, 2.03f * floorDirectionZ, 0.53f, 0.006f, 0.10f, orientation, rgb(0x2E465D))

    for (row in tierBands.flatten()) {
        val depth = row.outerRadius - row.innerRadius
        val stairCenter = ringPoint(row.centerRadius, 0f, azimuth)
        val stairHeight = row.height - 0.014f
        addBox(stairCenter.x, 0f, stairCenter.z, 0.54f, stairHeight, depth, orientation, rgb(0x344860))
        val nosing = ringPoint(row.innerRadius + 0.037f, stairHeight + 0.001f, azimuth)
        addBox(nosing.x, nosing.y, nosing.z, 0.47f, 0.004f, 0.022f, orientation, rgb(0x62849F))
    }
}

internal fun buildStadiumTerraces(): Map<String, FloatArray> = seatingZones.associate { zone ->
    val accent = rgb(zone.accent)
    val rows = tierBands[zone.band]
    val mesh = MeshBuilder()
    for (quadrant in zone.quadrants step zone.stride) {
        var bottom = tierBands.getOrNull(zone.band - 1)?.last()?.height ?: 0f
        for ((index, row) in rows.withIndex()) {
            val tread = blend(rgb(0x25334A), accent, if (index == 0) 0.17f else 0.22f)
            val edge = row.innerRadius + 0.027f
            val riser = shade(tread, 0.67f)
            mesh.addSectorSurface(row.innerRadius, edge, row.height, quadrant, shade(accent, 0.65f))
            mesh.addSectorSurface(edge, row.outerRadius, row.height, quadrant, tread)
            mesh.addSectorFace(row.innerRadius, bottom, row.height - 0.044f, quadrant, riser)
            mesh.addSectorFace(row.innerRadius, row.height - 0.044f, row.height - 0.017f, quadrant, shade(accent, 0.83f))
            mesh.addSectorFace(row.innerRadius, row.height - 0.017f, row.height, quadrant, riser)
            mesh.addSectorFace(row.outerRadius, bottom, row.height, quadrant, shade(tread, 0.70f))
            mesh.addAisleWalls(row, bottom, quadrant, shade(tread, 0.58f))
            bottom = row.height
        }
    }
    zone.code to mesh.toFloatArray()
}

internal fun layoutStadiumSeats(seats: List<StadiumSeat>): List<StadiumSeatPose> = buildList {
    val seatsByZone = seats.groupBy { it.zoneCode }
    for (zone in seatingZones) {
        val zoneSeats = seatsByZone[zone.code].orEmpty()
        val quadrantCount = (zone.quadrants.last - zone.quadrants.first) / zone.stride + 1
        val frontCount = zoneSeats.size / 2 + zoneSeats.size % 2
        var seatIndex = 0
        for ((rowIndex, row) in tierBands[zone.band].withIndex()) {
            val rowCount = if (rowIndex == 0) frontCount else zoneSeats.size - frontCount
            for ((position, quadrant) in (zone.quadrants step zone.stride).withIndex()) {
                val count = rowCount / quadrantCount + if (position < rowCount % quadrantCount) 1 else 0
                if (count == 0) continue
                val radius = row.centerRadius
                val halfAisle = aisleAngle(radius)
                val sectorSpan = QUADRANT_ANGLE - 2 * halfAisle
                val pitch = minOf(sectorSpan / count, 0.86 / radius)
                val seatWidth = minOf(0.40f, (pitch * radius * 0.78).toFloat())
                val blockCenter = (quadrant + 0.5) * QUADRANT_ANGLE
                for (index in 0 until count) {
                    val azimuth = blockCenter + (index - (count - 1) / 2.0) * pitch
                    val point = ringPoint(radius, row.height, azimuth)
                    add(StadiumSeatPose(zoneSeats[seatIndex++], point.x, point.y, point.z, seatWidth, (QUADRANT_ANGLE - azimuth).toFloat()))
                }
            }
        }
    }
}

internal data class StadiumChairMesh(val vertices: FloatArray, val offsets: IntArray)

internal fun buildStadiumChairs(poses: List<StadiumSeatPose>): StadiumChairMesh {
    val mesh = MeshBuilder()
    val offsets = IntArray(poses.size + 1)
    poses.forEachIndexed { index, pose ->
        mesh.addChair(pose)
        offsets[index + 1] = mesh.floatCount
    }
    return StadiumChairMesh(mesh.toFloatArray(), offsets)
}

private fun MeshBuilder.addChair(pose: StadiumSeatPose) {
    val shell = rgb(0x293548)
    val mount = rgb(0x172236)
    val upholstery = when (pose.seat.status) {
        StadiumSeatStatus.AVAILABLE -> rgb(0x22C55E)
        StadiumSeatStatus.HELD -> rgb(0xF59E0B)
        StadiumSeatStatus.SOLD -> rgb(0xEF4444)
        StadiumSeatStatus.SELECTED -> rgb(0x2563EB)
    }
    val width = pose.width
    val cosine = cos(pose.angle)
    val sine = sin(pose.angle)
    fun point(x: Float, y: Float, z: Float) = Point3(
        pose.x + cosine * x + sine * z,
        pose.y + y,
        pose.z - sine * x + cosine * z
    )

    if (pose.seat.status == StadiumSeatStatus.SELECTED) {
        addBox(pose.x, pose.y + 0.002f, pose.z, width * 0.98f, 0.011f, 0.236f, pose.angle, upholstery)
    }
    for (side in listOf(-0.29f, 0.29f)) {
        val leg = point(width * side, 0f, 0.019f)
        addBox(leg.x, leg.y, leg.z, width * 0.14f, 0.095f, 0.098f, pose.angle, mount)
    }

    val top = cushionOutline(1f).map { (x, z) -> point(x * width, 0.103f, z) }
    val bottom = cushionOutline(0.85f).map { (x, z) -> point(x * width, 0.072f, z) }
    addPanel(top, shell)
    addPanel(cushionOutline(0.81f).map { (x, z) -> point(x * width, 0.108f, z) }, shade(upholstery, 0.82f))
    addPanelEdges(bottom, top, shade(shell, 0.77f))

    val innerBack = backProfile.map { (x, y) -> point(x * width, y, backDepth(y)) }
    val outerBack = backProfile.map { (x, y) -> point(x * width, y, backDepth(y) + 0.027f) }
    addPanel(innerBack, shade(shell, 0.87f))
    addPanel(outerBack, shade(shell, 1.22f))
    addPanelEdges(innerBack, outerBack, shade(shell, 1.03f))

    val backInsert = listOf(-0.35f to 0.111f, 0.35f to 0.111f, 0.38f to 0.178f, 0.27f to 0.198f, -0.27f to 0.198f, -0.38f to 0.178f)
    addPanel(backInsert.map { (x, y) -> point(x * width, y, backDepth(y) - 0.003f) }, shade(upholstery, 0.72f))
    addPanel(
        listOf(outerBack[4], outerBack[5], point(-0.24f * width, 0.198f, backDepth(0.198f) + 0.028f), point(0.24f * width, 0.198f, backDepth(0.198f) + 0.028f)),
        upholstery
    )

    val label = point(0f, 0.121f, -0.028f)
    val labelColor = when (pose.seat.status) {
        StadiumSeatStatus.AVAILABLE, StadiumSeatStatus.HELD -> rgb(0x0B1628)
        StadiumSeatStatus.SOLD, StadiumSeatStatus.SELECTED -> rgb(0xFFFFFF)
    }
    addSeatNumber(label.x, label.y, label.z, width * 0.72f, pose.angle + PI.toFloat(), pose.seat.number, labelColor)
}

private val cushionProfile = listOf(
    -0.39f to -0.116f, 0.39f to -0.116f, 0.50f to -0.084f, 0.48f to 0.032f,
    0.36f to 0.062f, -0.36f to 0.062f, -0.48f to 0.032f, -0.50f to -0.084f
)

private fun cushionOutline(scale: Float) = cushionProfile.map { (x, z) -> x * scale to z * scale }

private val backProfile = listOf(
    -0.35f to 0.083f, 0.35f to 0.083f, 0.44f to 0.133f, 0.45f to 0.181f,
    0.28f to 0.216f, -0.28f to 0.216f, -0.45f to 0.181f, -0.44f to 0.133f
)

private fun backDepth(y: Float) = 0.052f + (y - 0.083f) * 0.29f

private fun MeshBuilder.addPanel(points: List<Point3>, color: Color3) {
    for (index in 1 until points.lastIndex) addTriangle(points[0], points[index], points[index + 1], color)
}

private fun MeshBuilder.addPanelEdges(first: List<Point3>, second: List<Point3>, color: Color3) {
    for (index in first.indices) {
        val next = (index + 1) % first.size
        addQuad(first[index], first[next], second[next], second[index], color)
    }
}

private fun MeshBuilder.addSectorSurface(inner: Float, outer: Float, y: Float, quadrant: Int, color: Color3) {
    for (segment in 0 until SECTOR_SEGMENTS) {
        val first = segment.toDouble() / SECTOR_SEGMENTS
        val second = (segment + 1.0) / SECTOR_SEGMENTS
        addQuad(
            sectorPoint(inner, y, quadrant, first), sectorPoint(outer, y, quadrant, first),
            sectorPoint(outer, y, quadrant, second), sectorPoint(inner, y, quadrant, second), color
        )
    }
}

private fun MeshBuilder.addSectorFace(radius: Float, bottom: Float, top: Float, quadrant: Int, color: Color3) {
    for (segment in 0 until SECTOR_SEGMENTS) {
        val first = segment.toDouble() / SECTOR_SEGMENTS
        val second = (segment + 1.0) / SECTOR_SEGMENTS
        addQuad(
            sectorPoint(radius, bottom, quadrant, first), sectorPoint(radius, top, quadrant, first),
            sectorPoint(radius, top, quadrant, second), sectorPoint(radius, bottom, quadrant, second), color
        )
    }
}

private fun MeshBuilder.addAisleWalls(row: TierRow, bottom: Float, quadrant: Int, color: Color3) {
    for (edge in listOf(0.0, 1.0)) {
        addQuad(
            sectorPoint(row.innerRadius, bottom, quadrant, edge), sectorPoint(row.innerRadius, row.height, quadrant, edge),
            sectorPoint(row.outerRadius, row.height, quadrant, edge), sectorPoint(row.outerRadius, bottom, quadrant, edge), color
        )
    }
}

private fun blend(from: Color3, to: Color3, fraction: Float) = Color3(
    from.red + (to.red - from.red) * fraction,
    from.green + (to.green - from.green) * fraction,
    from.blue + (to.blue - from.blue) * fraction
)

private fun aisleAngle(radius: Float) = asin((AISLE_HALF_WIDTH / radius).toDouble())

private fun sectorPoint(radius: Float, y: Float, quadrant: Int, fraction: Double): Point3 {
    val inset = aisleAngle(radius)
    val angle = quadrant * QUADRANT_ANGLE + inset + (QUADRANT_ANGLE - 2 * inset) * fraction
    return ringPoint(radius, y, angle)
}

private fun ringPoint(radius: Float, y: Float, azimuth: Double) =
    Point3(radius * cos(azimuth).toFloat(), y, radius * sin(azimuth).toFloat())
