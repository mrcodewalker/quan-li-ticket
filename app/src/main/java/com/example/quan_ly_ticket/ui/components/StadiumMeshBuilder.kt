package com.example.quan_ly_ticket.ui.components

import kotlin.math.cos
import kotlin.math.sin

internal const val FLOATS_PER_VERTEX = 6

internal data class Point3(val x: Float, val y: Float, val z: Float)
internal data class Color3(val red: Float, val green: Float, val blue: Float)

internal class MeshBuilder {
    private var vertices = FloatArray(4096)
    var floatCount = 0
        private set

    fun addQuad(a: Point3, b: Point3, c: Point3, d: Point3, color: Color3) {
        addTriangle(a, b, c, color)
        addTriangle(a, c, d, color)
    }

    fun addTriangle(a: Point3, b: Point3, c: Point3, color: Color3) {
        addTriangle(a, b, c, color, color, color)
    }

    fun addTriangle(a: Point3, b: Point3, c: Point3, colorA: Color3, colorB: Color3, colorC: Color3) {
        addVertex(a, colorA)
        addVertex(b, colorB)
        addVertex(c, colorC)
    }

    fun addCylinder(radius: Float, bottomY: Float, height: Float, color: Color3) {
        val segments = 96
        val centerBottom = Point3(0f, bottomY, 0f)
        val centerTop = Point3(0f, bottomY + height, 0f)
        for (segment in 0 until segments) {
            val first = Math.toRadians(segment * 360.0 / segments)
            val second = Math.toRadians((segment + 1) * 360.0 / segments)
            val bottomA = point(radius, bottomY, first)
            val bottomB = point(radius, bottomY, second)
            val topA = point(radius, bottomY + height, first)
            val topB = point(radius, bottomY + height, second)
            addTriangle(centerBottom, bottomB, bottomA, shade(color, 0.62f))
            addTriangle(centerTop, topA, topB, color)
            addQuad(bottomA, bottomB, topB, topA, shade(color, 0.78f))
        }
    }

    fun addBox(centerX: Float, bottomY: Float, centerZ: Float, width: Float, height: Float, depth: Float, angle: Float, color: Color3) {
        val cosAngle = cos(angle)
        val sinAngle = sin(angle)
        fun point(x: Float, y: Float, z: Float): Point3 = Point3(
            centerX + x * cosAngle + z * sinAngle,
            bottomY + y,
            centerZ - x * sinAngle + z * cosAngle
        )

        val x = width / 2f
        val z = depth / 2f
        val p = listOf(
            point(-x, 0f, -z), point(x, 0f, -z), point(x, height, -z), point(-x, height, -z),
            point(-x, 0f, z), point(x, 0f, z), point(x, height, z), point(-x, height, z)
        )
        addQuad(p[0], p[1], p[2], p[3], shade(color, 0.66f))
        addQuad(p[5], p[4], p[7], p[6], shade(color, 0.72f))
        addQuad(p[4], p[0], p[3], p[7], shade(color, 0.82f))
        addQuad(p[1], p[5], p[6], p[2], shade(color, 0.76f))
        addQuad(p[3], p[2], p[6], p[7], color)
        addQuad(p[4], p[5], p[1], p[0], shade(color, 0.55f))
    }

    fun addSeatNumber(centerX: Float, y: Float, centerZ: Float, maxWidth: Float, angle: Float, number: String, color: Color3) {
        val digits = number.filter(Char::isDigit).takeLast(3)
        if (digits.isEmpty()) return

        val digitWidth = minOf(0.09f, maxWidth / (digits.length + (digits.length - 1) * 0.2f))
        val digitHeight = minOf(0.115f, digitWidth * 1.3f)
        val gap = digitWidth * 0.2f
        val fullWidth = digits.length * digitWidth + (digits.length - 1) * gap
        val startX = -fullWidth / 2f + digitWidth / 2f
        digits.forEachIndexed { index, digit ->
            addSevenSegmentDigit(
                centerX = centerX,
                y = y,
                centerZ = centerZ,
                originX = startX + index * (digitWidth + gap),
                width = digitWidth,
                height = digitHeight,
                angle = angle,
                digit = digit,
                color = color
            )
        }
    }

    private fun addSevenSegmentDigit(
        centerX: Float,
        y: Float,
        centerZ: Float,
        originX: Float,
        width: Float,
        height: Float,
        angle: Float,
        digit: Char,
        color: Color3
    ) {
        val activeSegments = when (digit) {
            '0' -> setOf(0, 1, 2, 3, 4, 5)
            '1' -> setOf(1, 2)
            '2' -> setOf(0, 1, 6, 4, 3)
            '3' -> setOf(0, 1, 6, 2, 3)
            '4' -> setOf(5, 6, 1, 2)
            '5' -> setOf(0, 5, 6, 2, 3)
            '6' -> setOf(0, 5, 6, 4, 3, 2)
            '7' -> setOf(0, 1, 2)
            '8' -> setOf(0, 1, 2, 3, 4, 5, 6)
            '9' -> setOf(0, 1, 2, 3, 5, 6)
            else -> emptySet()
        }
        val thickness = width * 0.18f
        val verticalHeight = height * 0.34f
        val halfWidth = width * 0.38f
        val halfHeight = height * 0.5f
        val bars = listOf(
            floatArrayOf(0f, halfHeight - thickness / 2f, width * 0.76f, thickness),
            floatArrayOf(halfWidth, height * 0.25f, thickness, verticalHeight),
            floatArrayOf(halfWidth, -height * 0.25f, thickness, verticalHeight),
            floatArrayOf(0f, -halfHeight + thickness / 2f, width * 0.76f, thickness),
            floatArrayOf(-halfWidth, -height * 0.25f, thickness, verticalHeight),
            floatArrayOf(-halfWidth, height * 0.25f, thickness, verticalHeight),
            floatArrayOf(0f, 0f, width * 0.76f, thickness)
        )
        activeSegments.forEach { segment ->
            val bar = bars[segment]
            addFlatRect(
                centerX,
                y,
                centerZ,
                originX + bar[0],
                bar[1],
                bar[2],
                bar[3],
                angle,
                color
            )
        }
    }

    private fun addFlatRect(
        centerX: Float,
        y: Float,
        centerZ: Float,
        localX: Float,
        localZ: Float,
        width: Float,
        height: Float,
        angle: Float,
        color: Color3
    ) {
        val cosAngle = cos(angle)
        val sinAngle = sin(angle)
        fun point(x: Float, z: Float): Point3 = Point3(
            centerX + x * cosAngle + z * sinAngle,
            y,
            centerZ - x * sinAngle + z * cosAngle
        )
        val halfWidth = width / 2f
        val halfHeight = height / 2f
        addQuad(
            point(localX - halfWidth, localZ - halfHeight),
            point(localX + halfWidth, localZ - halfHeight),
            point(localX + halfWidth, localZ + halfHeight),
            point(localX - halfWidth, localZ + halfHeight),
            color
        )
    }

    fun toFloatArray(): FloatArray = vertices.copyOf(floatCount)

    private fun addVertex(point: Point3, color: Color3) {
        if (floatCount + FLOATS_PER_VERTEX > vertices.size) vertices = vertices.copyOf(vertices.size * 2)
        vertices[floatCount++] = point.x
        vertices[floatCount++] = point.y
        vertices[floatCount++] = point.z
        vertices[floatCount++] = color.red
        vertices[floatCount++] = color.green
        vertices[floatCount++] = color.blue
    }

    private fun point(radius: Float, y: Float, angle: Double) =
        Point3(cos(angle).toFloat() * radius, y, sin(angle).toFloat() * radius)
}

internal fun rgb(value: Int): Color3 = Color3(
    ((value shr 16) and 0xFF) / 255f,
    ((value shr 8) and 0xFF) / 255f,
    (value and 0xFF) / 255f
)

internal fun shade(color: Color3, factor: Float) = Color3(
    (color.red * factor).coerceAtMost(1f),
    (color.green * factor).coerceAtMost(1f),
    (color.blue * factor).coerceAtMost(1f)
)
