package com.example.quan_ly_ticket.ui.components

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

internal data class StadiumStageMesh(
    val structure: FloatArray,
    val lights: FloatArray,
    val beams: FloatArray
)

internal fun buildStadiumStageMesh(): StadiumStageMesh = ConcertStageBuilder().build()

private const val FULL_TURN = 2.0 * PI
private const val DECK_HEIGHT = 0.51f

private class ConcertStageBuilder {
    private val structure = MeshBuilder()
    private val lights = MeshBuilder()
    private val beams = MeshBuilder()

    private val deck = rgb(0x26354E)
    private val housing = rgb(0x141E32)
    private val trim = rgb(0x5F7494)
    private val steel = rgb(0xB7C9DC)
    private val cyan = rgb(0x46DBFF)
    private val indigo = rgb(0x827AFF)
    private val pink = rgb(0xF477BC)
    private val white = rgb(0xDBF4FF)
    private val accents = listOf(cyan, indigo, pink, indigo)

    fun build(): StadiumStageMesh {
        addDeck()
        addAccessStairs()
        addEquipment()
        addTruss()
        addMediaRing()
        addStageLights()
        return StadiumStageMesh(structure.toFloatArray(), lights.toFloatArray(), beams.toFloatArray())
    }

    private fun addDeck() {
        structure.addRing(1.45f, 0.012f, 1.55f, 0.060f, housing)
        structure.addRing(1.55f, 0.060f, 1.55f, 0.106f, trim)
        structure.addRing(1.55f, 0.106f, 1.49f, 0.148f, deck)
        structure.addRing(1.49f, 0.148f, 1.49f, 0.375f, housing)
        structure.addRing(1.49f, 0.375f, 1.53f, 0.406f, trim)
        structure.addRing(1.53f, 0.406f, 1.53f, 0.448f, deck)
        structure.addRing(1.53f, 0.448f, 1.45f, DECK_HEIGHT, trim)
        structure.addDisc(1.45f, DECK_HEIGHT, deck)

        repeat(4) { quadrant ->
            val from = quadrant * FULL_TURN / 4
            val to = from + FULL_TURN / 4
            val color = accents[quadrant]
            repeat(5) { panel ->
                val center = from + 0.32 + panel * 0.232
                structure.addRing(1.503f, 0.177f, 1.503f, 0.353f, deck, center - 0.104, center + 0.104, 6)
                lights.addRing(1.515f, 0.206f, 1.515f, 0.292f, shade(color, 0.75f), center - 0.088, center + 0.088, 4)
                lights.addRing(1.515f, 0.306f, 1.515f, 0.327f, color, center - 0.088, center + 0.088, 4)
            }
            lights.addRing(1.375f, 0.528f, 1.41f, 0.528f, color, from + 0.20, to - 0.20, 16)
            structure.addRing(0.98f, 0.524f, 1.01f, 0.524f, trim, from + 0.08, to - 0.08, 16)
        }
    }

    private fun addAccessStairs() {
        repeat(4) { side ->
            val angle = side * FULL_TURN / 4
            val rotation = (PI / 2 - angle).toFloat()
            repeat(4) { step ->
                val radius = 1.835f - step * 0.117f
                val height = 0.103f * (step + 1)
                val tread = onRing(radius, 0f, angle)
                structure.addBox(tread.x, tread.y, tread.z, 0.44f, height, 0.17f, rotation, deck)
                val edge = onRing(radius + 0.067f, height + 0.012f, angle)
                lights.addBox(edge.x, edge.y, edge.z, 0.373f, 0.012f, 0.026f, rotation, shade(white, 0.77f))
            }

            val tangent = onRing(1f, 0f, angle + PI / 2)
            for (offset in listOf(-0.218f, 0.218f)) {
                val outer = onRing(1.81f, 0.103f, angle) + tangent * offset
                val inner = onRing(1.49f, 0.412f, angle) + tangent * offset
                val handrailHeight = Point3(0f, 0.19f, 0f)
                structure.addRod(outer, outer + handrailHeight, 0.018f, trim)
                structure.addRod(inner, inner + handrailHeight, 0.018f, trim)
                structure.addRod(outer + handrailHeight, inner + handrailHeight, 0.019f, steel)
            }
        }
    }

    private fun addEquipment() {
        structure.addRing(0.57f, DECK_HEIGHT, 0.57f, 0.566f, housing)
        structure.addRing(0.58f, 0.566f, 0.55f, 0.594f, trim)
        structure.addDisc(0.55f, 0.594f, rgb(0x384965))
        repeat(4) { index ->
            val angle = (index + 0.5) * FULL_TURN / 4
            addMonitor(angle)
            lights.addRing(0.578f, 0.534f, 0.578f, 0.554f, shade(accents[index], 0.75f), angle - 0.57, angle + 0.57, 16)
        }
        structure.addDisc(0.119f, 0.609f, housing, 18)
        structure.addRod(Point3(0f, 0.606f, 0f), Point3(0f, 0.915f, 0f), 0.021f, steel)
        structure.addRod(Point3(-0.052f, 0.912f, 0f), Point3(0.049f, 0.96f, 0f), 0.023f, trim)
    }

    private fun addMonitor(angle: Double) {
        val tangent = onRing(1f, 0f, angle + PI / 2)
        fun corner(radius: Float, y: Float, offset: Float) = onRing(radius, y, angle) + tangent * offset

        val width = 0.112f
        val frontLeft = corner(0.78f, DECK_HEIGHT + 0.036f, -width)
        val frontRight = corner(0.78f, DECK_HEIGHT + 0.036f, width)
        val backLeft = corner(0.95f, DECK_HEIGHT + 0.108f, -width)
        val backRight = corner(0.95f, DECK_HEIGHT + 0.108f, width)
        structure.addQuad(frontLeft, frontRight, backRight, backLeft, shade(trim, 0.71f))
        structure.addQuad(
            frontLeft.copy(y = DECK_HEIGHT), frontRight.copy(y = DECK_HEIGHT), frontRight, frontLeft, housing
        )
        structure.addQuad(backLeft.copy(y = DECK_HEIGHT), backRight.copy(y = DECK_HEIGHT), backRight, backLeft, housing)
        structure.addQuad(frontLeft.copy(y = DECK_HEIGHT), backLeft.copy(y = DECK_HEIGHT), backLeft, frontLeft, housing)
        structure.addQuad(frontRight.copy(y = DECK_HEIGHT), backRight.copy(y = DECK_HEIGHT), backRight, frontRight, housing)
    }

    private fun addTruss() {
        structure.addCircularRod(1.43f, 1.91f, 0.032f, steel)
        structure.addCircularRod(1.43f, 1.67f, 0.031f, trim)
        structure.addCircularRod(1.21f, 1.91f, 0.026f, trim)

        repeat(24) { bay ->
            val angle = bay * FULL_TURN / 24
            val top = onRing(1.43f, 1.91f, angle)
            val low = onRing(1.43f, 1.67f, angle)
            val nextLow = onRing(1.43f, 1.67f, angle + FULL_TURN / 24)
            structure.addRod(low, top, 0.019f, trim)
            structure.addRod(top, nextLow, 0.017f, steel)
            structure.addRod(top, onRing(1.21f, 1.91f, angle + FULL_TURN / 48), 0.017f, trim)
        }
        repeat(4) { index ->
            val angle = (index + 0.5) * FULL_TURN / 4
            val inner = onRing(1.23f, DECK_HEIGHT, angle)
            val outer = onRing(1.38f, DECK_HEIGHT, angle)
            val tower = onRing(1.305f, DECK_HEIGHT, angle)
            val rotation = (PI / 2 - angle).toFloat()
            structure.addBox(tower.x, tower.y, tower.z, 0.19f, 0.055f, 0.22f, rotation, housing)
            structure.addRod(inner, inner.copy(y = 1.91f), 0.028f, trim)
            structure.addRod(outer, outer.copy(y = 1.67f), 0.032f, steel)
            repeat(4) { brace ->
                val y = 0.57f + brace * 0.275f
                structure.addRod(inner.copy(y = y), outer.copy(y = y), 0.017f, trim)
                structure.addRod(inner.copy(y = y + 0.275f), outer.copy(y = y), 0.016f, trim)
            }
            structure.addRod(inner.copy(y = 1.91f), onRing(0.67f, 1.91f, angle), 0.031f, trim)
        }
    }

    private fun addMediaRing() {
        structure.addRing(0.55f, 1.64f, 0.687f, 1.64f, housing)
        structure.addRing(0.687f, 1.64f, 0.695f, 1.90f, housing)
        structure.addRing(0.695f, 1.90f, 0.64f, 1.94f, trim)
        structure.addRing(0.55f, 1.64f, 0.55f, 1.94f, housing)
        structure.addRing(0.55f, 1.94f, 0.64f, 1.94f, deck)

        val barHeights = listOf(0.036f, 0.058f, 0.103f, 0.075f, 0.037f, 0.086f, 0.115f, 0.062f, 0.032f)
        repeat(8) { screen ->
            val center = screen * FULL_TURN / 8
            val color = accents[screen % accents.size]
            structure.addRing(0.710f, 1.676f, 0.718f, 1.881f, rgb(0x222C52), center - 0.354, center + 0.354, 16)
            lights.addRing(0.724f, 1.674f, 0.725f, 1.699f, color, center - 0.341, center + 0.341, 12)
            lights.addRing(0.728f, 1.852f, 0.729f, 1.864f, shade(color, 0.70f), center - 0.341, center + 0.341, 12)
            barHeights.forEachIndexed { bar, height ->
                val angle = center + (bar - barHeights.lastIndex / 2) * 0.066
                val barColor = if (bar in 2..5) color else shade(white, 0.82f)
                lights.addRing(0.727f, 1.719f, 0.727f, 1.719f + height, barColor, angle - 0.022, angle + 0.022, 2)
            }
        }
    }

    private fun addStageLights() {
        repeat(12) { index ->
            val angle = (index + 0.5) * FULL_TURN / 12
            val color = accents[(index / 2 + index % 2) % accents.size]
            val mount = onRing(1.40f, 1.66f, angle)
            val origin = onRing(1.31f, 1.52f, angle)
            val aim = onRing(0.79f, DECK_HEIGHT + 0.026f, angle + PI / 2)
            val axis = (aim - origin).normalized()
            val rim = origin + axis * 0.078f
            val lens = origin + axis * 0.091f
            structure.addRod(mount, origin, 0.034f, trim)
            structure.addRod(origin, rim, 0.073f, housing, sides = 8)
            structure.addFace(rim, axis, 0.073f, trim)
            lights.addFace(lens, axis, 0.055f, color)

            if (index % 2 == 0) {
                beams.addBeam(lens, aim, color)
            }
        }
    }
}

private fun MeshBuilder.addRing(
    fromRadius: Float,
    fromY: Float,
    toRadius: Float,
    toY: Float,
    color: Color3,
    start: Double = 0.0,
    end: Double = FULL_TURN,
    segments: Int = 64
) {
    val segmentSize = (end - start) / segments
    repeat(segments) { segment ->
        val first = start + segment * segmentSize
        val next = first + segmentSize
        val lighting = (0.89 + 0.11 * cos(first + segmentSize * 0.5 - 0.8)).toFloat()
        addQuad(
            onRing(fromRadius, fromY, first),
            onRing(toRadius, toY, first),
            onRing(toRadius, toY, next),
            onRing(fromRadius, fromY, next),
            shade(color, lighting)
        )
    }
}

private fun MeshBuilder.addDisc(radius: Float, y: Float, color: Color3, segments: Int = 64) {
    val center = Point3(0f, y, 0f)
    val step = FULL_TURN / segments
    repeat(segments) { segment ->
        addTriangle(center, onRing(radius, y, (segment + 1) * step), onRing(radius, y, segment * step), color)
    }
}

private fun MeshBuilder.addCircularRod(radius: Float, y: Float, thickness: Float, color: Color3) {
    addRing(radius + thickness, y, radius, y + thickness, color, segments = 56)
    addRing(radius, y + thickness, radius - thickness, y, shade(color, 0.79f), segments = 56)
    addRing(radius - thickness, y, radius, y - thickness, shade(color, 0.57f), segments = 56)
    addRing(radius, y - thickness, radius + thickness, y, shade(color, 0.69f), segments = 56)
}

private fun MeshBuilder.addRod(from: Point3, to: Point3, radius: Float, color: Color3, sides: Int = 4) {
    val axis = (to - from).normalized()
    val right = axis.perpendicular()
    val up = axis.cross(right)
    val step = FULL_TURN / sides
    var first = right * radius
    repeat(sides) { side ->
        val angle = (side + 1) * step
        val next = right * (cos(angle).toFloat() * radius) + up * (sin(angle).toFloat() * radius)
        val faceColor = shade(color, (0.78 + 0.22 * cos(angle - step / 2)).toFloat())
        addQuad(from + first, from + next, to + next, to + first, faceColor)
        first = next
    }
}

private fun MeshBuilder.addFace(center: Point3, axis: Point3, radius: Float, color: Color3) {
    val right = axis.perpendicular()
    val up = axis.cross(right)
    val step = FULL_TURN / 8
    var first = right * radius
    repeat(8) { segment ->
        val angle = (segment + 1) * step
        val next = right * (cos(angle).toFloat() * radius) + up * (sin(angle).toFloat() * radius)
        addTriangle(center, center + first, center + next, color)
        first = next
    }
}

private fun MeshBuilder.addBeam(origin: Point3, target: Point3, color: Color3) {
    val dark = rgb(0x000000)
    val core = shade(color, 0.22f)
    val end = shade(color, 0.09f)
    val axis = (target - origin).normalized()
    val horizontal = axis.perpendicular()
    val vertical = axis.cross(horizontal)
    for (across in listOf(horizontal, vertical)) {
        for (side in listOf(-1f, 1f)) {
            val sourceEdge = origin + across * (side * 0.032f)
            val targetEdge = target + across * (side * 0.116f)
            addTriangle(origin, sourceEdge, targetEdge, core, dark, dark)
            addTriangle(origin, targetEdge, target, core, dark, end)
        }
    }

    // A separate falloff on the deck gives the beam a visible landing point.
    repeat(16) { segment ->
        val first = segment * FULL_TURN / 16
        val next = (segment + 1) * FULL_TURN / 16
        val poolA = target + onRing(0.174f, 0f, first)
        val poolB = target + onRing(0.174f, 0f, next)
        addTriangle(target, poolA, poolB, shade(color, 0.27f), dark, dark)
    }
}

private fun onRing(radius: Float, y: Float, angle: Double) =
    Point3(radius * cos(angle).toFloat(), y, radius * sin(angle).toFloat())

private operator fun Point3.plus(other: Point3) = Point3(x + other.x, y + other.y, z + other.z)
private operator fun Point3.minus(other: Point3) = Point3(x - other.x, y - other.y, z - other.z)
private operator fun Point3.times(factor: Float) = Point3(x * factor, y * factor, z * factor)

private fun Point3.normalized() = this * (1f / sqrt(x * x + y * y + z * z))

private fun Point3.cross(other: Point3) =
    Point3(y * other.z - z * other.y, z * other.x - x * other.z, x * other.y - y * other.x)

private fun Point3.perpendicular(): Point3 {
    val reference = if (abs(y) < 0.9f) Point3(0f, 1f, 0f) else Point3(1f, 0f, 0f)
    return cross(reference).normalized()
}
