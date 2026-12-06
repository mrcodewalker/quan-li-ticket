package com.example.quan_ly_ticket.ui.components

import android.content.Context
import android.opengl.GLES20
import android.opengl.GLSurfaceView
import android.opengl.Matrix
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.ViewConfiguration
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

private val arenaZones = listOf("STAGE-V", "VIP-A", "VIP-B", "PLATINUM", "FANZONE", "PREM-S")

enum class StadiumSeatStatus {
    AVAILABLE,
    HELD,
    SOLD,
    SELECTED
}

data class StadiumSeat(
    val zoneCode: String,
    val number: String,
    val status: StadiumSeatStatus
)

@Composable
fun Stadium3DView(
    selectedZoneCode: String,
    seats: List<StadiumSeat>,
    onSeatTap: (zoneCode: String, seatNumber: String, status: StadiumSeatStatus) -> Unit,
    modifier: Modifier = Modifier,
    height: Dp = 230.dp
) {
    val lifecycleOwner = LocalLifecycleOwner.current
    val currentView = remember { mutableStateOf<StadiumSurfaceView?>(null) }
    val latestCallback by rememberUpdatedState(onSeatTap)

    DisposableEffect(lifecycleOwner, currentView.value) {
        val view = currentView.value
        if (view == null) {
            onDispose { }
        } else {
            val observer = LifecycleEventObserver { _, event ->
                when (event) {
                    Lifecycle.Event.ON_RESUME -> view.onResume()
                    Lifecycle.Event.ON_PAUSE -> view.onPause()
                    else -> Unit
                }
            }
            lifecycleOwner.lifecycle.addObserver(observer)
            if (lifecycleOwner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) view.onResume()
            onDispose {
                lifecycleOwner.lifecycle.removeObserver(observer)
                view.onPause()
            }
        }
    }

    AndroidView(
        factory = { context ->
            StadiumSurfaceView(context).also { view ->
                currentView.value = view
                view.onSeatTap = { zoneCode, number, status -> latestCallback(zoneCode, number, status) }
                view.selectedZoneCode = selectedZoneCode
                view.seats = seats
            }
        },
        update = { view ->
            view.onSeatTap = { zoneCode, number, status -> latestCallback(zoneCode, number, status) }
            view.selectedZoneCode = selectedZoneCode
            view.seats = seats
        },
        onRelease = { view ->
            view.onPause()
            if (currentView.value === view) currentView.value = null
        },
        modifier = modifier
            .fillMaxWidth()
            .height(height)
    )
}

private class StadiumSurfaceView(context: Context) : GLSurfaceView(context) {
    private val stadiumRenderer = StadiumRenderer()
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private val stopSmoothRendering = Runnable { renderMode = RENDERMODE_WHEN_DIRTY }
    private val scaleDetector = ScaleGestureDetector(context, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
        override fun onScaleBegin(detector: ScaleGestureDetector): Boolean {
            parent?.requestDisallowInterceptTouchEvent(true)
            return true
        }

        override fun onScale(detector: ScaleGestureDetector): Boolean {
            stadiumRenderer.cameraDistance =
                (stadiumRenderer.cameraDistance / detector.scaleFactor).coerceIn(8f, 18f)
            requestRender()
            return true
        }
    })

    private var downX = 0f
    private var downY = 0f
    private var previousX = 0f
    private var dragged = false
    private var scaling = false

    var onSeatTap: (String, String, StadiumSeatStatus) -> Unit = { _, _, _ -> }
    var selectedZoneCode: String
        get() = stadiumRenderer.selectedZoneCode
        set(value) {
            stadiumRenderer.selectedZoneCode = value
            requestRender()
        }
    var seats: List<StadiumSeat>
        get() = stadiumRenderer.seats
        set(value) {
            if (stadiumRenderer.updateSeats(value)) requestRender()
        }

    init {
        setEGLContextClientVersion(2)
        setRenderer(stadiumRenderer)
        renderMode = RENDERMODE_WHEN_DIRTY
        isClickable = true
        contentDescription = "Mô hình sân vận động 3D. Kéo để xoay, chụm hai ngón để thu phóng, chạm khu ghế để chọn."
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        scaleDetector.onTouchEvent(event)
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = event.x
                downY = event.y
                previousX = event.x
                dragged = false
                scaling = false
                parent?.requestDisallowInterceptTouchEvent(false)
            }
            MotionEvent.ACTION_POINTER_DOWN -> {
                scaling = true
                startSmoothRendering()
                parent?.requestDisallowInterceptTouchEvent(true)
            }
            MotionEvent.ACTION_MOVE -> {
                if (!scaleDetector.isInProgress && !scaling) {
                    val dx = event.x - previousX
                    if (abs(event.x - downX) > touchSlop && abs(event.x - downX) > abs(event.y - downY)) {
                        dragged = true
                        startSmoothRendering()
                        parent?.requestDisallowInterceptTouchEvent(true)
                        stadiumRenderer.rotateCameraBy(-dx * 0.32f)
                        requestRender()
                    }
                    previousX = event.x
                }
            }
            MotionEvent.ACTION_UP -> {
                val wasAnimating = dragged || scaling || scaleDetector.isInProgress
                if (!dragged && !scaling && !scaleDetector.isInProgress) {
                    performClick()
                    stadiumRenderer.hitSeat(event.x, event.y)?.let { seat ->
                        onSeatTap(seat.zoneCode, seat.number, seat.status)
                    }
                }
                parent?.requestDisallowInterceptTouchEvent(false)
                scaling = false
                if (wasAnimating) stopSmoothRenderingSoon()
            }
            MotionEvent.ACTION_CANCEL -> {
                parent?.requestDisallowInterceptTouchEvent(false)
                scaling = false
                stopSmoothRenderingSoon()
            }
        }
        return true
    }

    private fun startSmoothRendering() {
        removeCallbacks(stopSmoothRendering)
        renderMode = RENDERMODE_CONTINUOUSLY
    }

    private fun stopSmoothRenderingSoon() {
        removeCallbacks(stopSmoothRendering)
        postDelayed(stopSmoothRendering, 300L)
    }

    override fun performClick(): Boolean {
        super.performClick()
        return true
    }

}

private class StadiumRenderer : GLSurfaceView.Renderer {
    @Volatile var selectedZoneCode: String = "VIP-A"
    @Volatile var targetCameraYaw = 24f
    @Volatile var cameraDistance = 13f
    private var cameraYaw = 24f

    private var program = 0
    private var positionHandle = 0
    private var colorHandle = 0
    private var matrixHandle = 0
    private var brightnessHandle = 0
    private var width = 1
    private var height = 1
    private val projection = FloatArray(16)
    private val view = FloatArray(16)
    private val viewProjection = FloatArray(16)
    private lateinit var commonMesh: GpuMesh
    private lateinit var zoneMeshes: List<GpuMesh>
    private var builtSeatRevision = -1
    private var seatMeshes: Map<StadiumSeatStatus, GpuMesh> = emptyMap()
    private var seatPoses: List<SeatPose> = emptyList()
    @Volatile private var seatRevision = 0
    @Volatile private var projectedSeats: List<ProjectedSeat> = emptyList()
    @Volatile var seats: List<StadiumSeat> = emptyList()
        private set

    fun updateSeats(value: List<StadiumSeat>): Boolean {
        if (seats == value) return false
        seats = value.toList()
        seatRevision++
        return true
    }

    fun rotateCameraBy(deltaDegrees: Float) {
        targetCameraYaw = ((targetCameraYaw + deltaDegrees) % 360f + 360f) % 360f
    }

    fun hitSeat(x: Float, y: Float): StadiumSeat? {
        val closest = projectedSeats.minByOrNull { seat ->
            val dx = seat.x - x
            val dy = seat.y - y
            dx * dx + dy * dy
        } ?: return null
        val dx = closest.x - x
        val dy = closest.y - y
        val nearestSeatSpacing = projectedSeats.asSequence()
            .filter { it.seat.zoneCode == closest.seat.zoneCode && it.seat.number != closest.seat.number }
            .map { seat ->
                val spacingX = seat.x - closest.x
                val spacingY = seat.y - closest.y
                sqrt(spacingX * spacingX + spacingY * spacingY)
            }
            .minOrNull() ?: 16f
        val hitRadius = (nearestSeatSpacing * 0.48f).coerceIn(7f, 18f)
        return closest.seat.takeIf { dx * dx + dy * dy <= hitRadius * hitRadius }
    }

    override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
        GLES20.glClearColor(1f, 1f, 1f, 1f)
        GLES20.glEnable(GLES20.GL_DEPTH_TEST)
        GLES20.glDisable(GLES20.GL_CULL_FACE)
        program = createProgram(VERTEX_SHADER, FRAGMENT_SHADER)
        positionHandle = GLES20.glGetAttribLocation(program, "aPosition")
        colorHandle = GLES20.glGetAttribLocation(program, "aColor")
        matrixHandle = GLES20.glGetUniformLocation(program, "uMvp")
        brightnessHandle = GLES20.glGetUniformLocation(program, "uBrightness")

        val common = MeshBuilder()
        common.addCylinder(radius = 5.35f, bottomY = -0.38f, height = 0.38f, color = rgb(0x1B2A43))
        common.addCylinder(radius = 1.02f, bottomY = 0.30f, height = 0.24f, color = rgb(0x1D4ED8))
        common.addCylinder(radius = 0.78f, bottomY = 0.54f, height = 0.12f, color = rgb(0x38BDF8))
        common.addBox(0f, 0.66f, 0f, 0.34f, 0.62f, 0.34f, 0f, rgb(0xF8FAFC))
        commonMesh = uploadMesh(common.toFloatArray())
        zoneMeshes = arenaZones.indices.map { index -> uploadMesh(buildZoneBaseMesh(index)) }
        builtSeatRevision = -1
    }

    override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
        this.width = width.coerceAtLeast(1)
        this.height = height.coerceAtLeast(1)
        GLES20.glViewport(0, 0, this.width, this.height)
        Matrix.perspectiveM(projection, 0, 38f, this.width.toFloat() / this.height.toFloat(), 0.1f, 50f)
    }

    override fun onDrawFrame(gl: GL10?) {
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT or GLES20.GL_DEPTH_BUFFER_BIT)
        val yawDifference = ((targetCameraYaw - cameraYaw + 540f) % 360f) - 180f
        cameraYaw = if (abs(yawDifference) < 0.08f) targetCameraYaw else cameraYaw + yawDifference * 0.35f
        val yaw = Math.toRadians(cameraYaw.toDouble())
        val horizontalDistance = cameraDistance * 0.74f
        val eyeX = sin(yaw).toFloat() * horizontalDistance
        val eyeZ = cos(yaw).toFloat() * horizontalDistance
        Matrix.setLookAtM(view, 0, eyeX, 8.0f, eyeZ, 0f, 0.55f, 0f, 0f, 1f, 0f)
        Matrix.multiplyMM(viewProjection, 0, projection, 0, view, 0)
        rebuildSeatMeshesIfNeeded()
        updateProjectedSeats()

        GLES20.glUseProgram(program)
        drawMesh(commonMesh, 1f)
        zoneMeshes.forEachIndexed { index, mesh ->
            val brightness = if (arenaZones[index] == selectedZoneCode) 1.18f else 0.62f
            drawMesh(mesh, brightness)
        }
        StadiumSeatStatus.entries.forEach { status ->
            seatMeshes[status]?.let { drawMesh(it, 1f) }
        }
    }

    private fun drawMesh(mesh: GpuMesh, brightness: Float) {
        GLES20.glUniformMatrix4fv(matrixHandle, 1, false, viewProjection, 0)
        GLES20.glUniform1f(brightnessHandle, brightness)
        mesh.vertices.position(0)
        GLES20.glVertexAttribPointer(positionHandle, 3, GLES20.GL_FLOAT, false, FLOAT_STRIDE, mesh.vertices)
        mesh.vertices.position(3)
        GLES20.glVertexAttribPointer(colorHandle, 3, GLES20.GL_FLOAT, false, FLOAT_STRIDE, mesh.vertices)
        GLES20.glEnableVertexAttribArray(positionHandle)
        GLES20.glEnableVertexAttribArray(colorHandle)
        GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, mesh.vertexCount)
    }

    private fun buildZoneBaseMesh(zoneIndex: Int): FloatArray {
        val builder = MeshBuilder()
        val color = zoneColor(zoneIndex)
        val innerRadius = 1.18f + zoneIndex * 0.64f
        val outerRadius = innerRadius + 0.58f
        val innerHeight = 0.20f + zoneIndex * 0.18f
        val outerHeight = innerHeight + 0.18f

        for (segment in 0 until 144) {
            val start = Math.toRadians(segment * 2.5)
            val end = Math.toRadians((segment + 1) * 2.5)
            val innerA = pointOnRing(innerRadius, innerHeight, start)
            val innerB = pointOnRing(innerRadius, innerHeight, end)
            val outerA = pointOnRing(outerRadius, outerHeight, start)
            val outerB = pointOnRing(outerRadius, outerHeight, end)
            builder.addQuad(innerA, outerA, outerB, innerB, color)
            builder.addQuad(
                pointOnRing(outerRadius, outerHeight - 0.18f, start),
                pointOnRing(outerRadius, outerHeight, start),
                pointOnRing(outerRadius, outerHeight, end),
                pointOnRing(outerRadius, outerHeight - 0.18f, end),
                shade(color, 0.72f)
            )
        }

        return builder.toFloatArray()
    }

    private fun rebuildSeatMeshesIfNeeded() {
        val revision = seatRevision
        if (revision == builtSeatRevision) return
        val poses = buildSeatPoses(seats)
        val builders = StadiumSeatStatus.entries.associateWith { MeshBuilder() }
        poses.forEach { pose ->
            val builder = builders.getValue(pose.seat.status)
            val color = seatColor(pose.seat.status)
            builder.addBox(
                pose.x,
                pose.y,
                pose.z,
                pose.width,
                0.13f,
                0.17f,
                pose.angle,
                color
            )
            val textColor = if (pose.seat.status == StadiumSeatStatus.SOLD || pose.seat.status == StadiumSeatStatus.SELECTED) {
                rgb(0xFFFFFF)
            } else {
                rgb(0x102033)
            }
            builder.addSeatNumber(pose.x, pose.y + 0.145f, pose.z, pose.width * 0.86f, pose.angle, pose.seat.number, textColor)
        }
        seatMeshes = builders.mapNotNull { (status, builder) ->
            builder.toFloatArray().takeIf { it.isNotEmpty() }?.let { status to uploadMesh(it) }
        }.toMap()
        seatPoses = poses
        builtSeatRevision = revision
    }

    private fun buildSeatPoses(allSeats: List<StadiumSeat>): List<SeatPose> = buildList {
        arenaZones.forEachIndexed { zoneIndex, zoneCode ->
            val zoneSeats = allSeats.filter { it.zoneCode == zoneCode }
            if (zoneSeats.isEmpty()) return@forEachIndexed
            val firstRowCount = (zoneSeats.size + 1) / 2
            val innerRadius = 1.18f + zoneIndex * 0.64f
            val innerHeight = 0.20f + zoneIndex * 0.18f
            zoneSeats.forEachIndexed { seatIndex, seat ->
                val row = if (seatIndex < firstRowCount) 0 else 1
                val seatsInRow = if (row == 0) firstRowCount else zoneSeats.size - firstRowCount
                if (seatsInRow == 0) return@forEachIndexed
                val indexInRow = if (row == 0) seatIndex else seatIndex - firstRowCount
                val radius = innerRadius + 0.16f + row * 0.27f
                val angle = -Math.PI / 2 + (indexInRow + 0.5) * (2 * Math.PI / seatsInRow) + zoneIndex * 0.035
                val seatWidth = ((2 * Math.PI * radius / seatsInRow) * 0.58).toFloat().coerceAtMost(0.44f)
                add(
                    SeatPose(
                        seat = seat,
                        x = cos(angle).toFloat() * radius,
                        y = innerHeight + 0.08f + row * 0.075f,
                        z = sin(angle).toFloat() * radius,
                        width = seatWidth,
                        angle = angle.toFloat()
                    )
                )
            }
        }
    }

    private fun updateProjectedSeats() {
        val positions = ArrayList<ProjectedSeat>(seatPoses.size)
        val world = FloatArray(4)
        val clip = FloatArray(4)
        seatPoses.forEach { pose ->
            world[0] = pose.x
            world[1] = pose.y + 0.2f
            world[2] = pose.z
            world[3] = 1f
            Matrix.multiplyMV(clip, 0, viewProjection, 0, world, 0)
            val w = clip[3]
            if (w > 0f) {
                val ndcX = clip[0] / w
                val ndcY = clip[1] / w
                if (ndcX in -1f..1f && ndcY in -1f..1f) {
                    positions.add(
                        ProjectedSeat(
                            seat = pose.seat,
                            x = (ndcX + 1f) * width / 2f,
                            y = (1f - ndcY) * height / 2f
                        )
                    )
                }
            }
        }
        projectedSeats = positions
    }

    private fun pointOnRing(radius: Float, y: Float, angle: Double) =
        Point3(cos(angle).toFloat() * radius, y, sin(angle).toFloat() * radius)

    private fun zoneColor(index: Int): Color3 = when (index) {
        0 -> rgb(0x38BDF8)
        1 -> rgb(0x818CF8)
        2 -> rgb(0xE879F9)
        3 -> rgb(0xFBBF24)
        4 -> rgb(0x34D399)
        else -> rgb(0x94A3B8)
    }

    private fun seatColor(status: StadiumSeatStatus): Color3 = when (status) {
        StadiumSeatStatus.AVAILABLE -> rgb(0x22C55E)
        StadiumSeatStatus.HELD -> rgb(0xF59E0B)
        StadiumSeatStatus.SOLD -> rgb(0xEF4444)
        StadiumSeatStatus.SELECTED -> rgb(0x2563EB)
    }

    private fun createProgram(vertexSource: String, fragmentSource: String): Int {
        val vertexShader = compileShader(GLES20.GL_VERTEX_SHADER, vertexSource)
        val fragmentShader = compileShader(GLES20.GL_FRAGMENT_SHADER, fragmentSource)
        return GLES20.glCreateProgram().also { value ->
            GLES20.glAttachShader(value, vertexShader)
            GLES20.glAttachShader(value, fragmentShader)
            GLES20.glLinkProgram(value)
        }
    }

    private fun compileShader(type: Int, source: String): Int = GLES20.glCreateShader(type).also { shader ->
        GLES20.glShaderSource(shader, source)
        GLES20.glCompileShader(shader)
    }

    private fun uploadMesh(data: FloatArray): GpuMesh {
        val buffer = ByteBuffer.allocateDirect(data.size * Float.SIZE_BYTES)
            .order(ByteOrder.nativeOrder())
            .asFloatBuffer()
        buffer.put(data)
        buffer.position(0)
        return GpuMesh(buffer, data.size / FLOATS_PER_VERTEX)
    }

    private data class GpuMesh(val vertices: FloatBuffer, val vertexCount: Int)
    private data class SeatPose(
        val seat: StadiumSeat,
        val x: Float,
        val y: Float,
        val z: Float,
        val width: Float,
        val angle: Float
    )
    private data class ProjectedSeat(val seat: StadiumSeat, val x: Float, val y: Float)

    companion object {
        private const val FLOATS_PER_VERTEX = 6
        private const val FLOAT_STRIDE = FLOATS_PER_VERTEX * Float.SIZE_BYTES
        private const val VERTEX_SHADER = """
            attribute vec3 aPosition;
            attribute vec3 aColor;
            uniform mat4 uMvp;
            uniform float uBrightness;
            varying vec3 vColor;
            void main() {
                gl_Position = uMvp * vec4(aPosition, 1.0);
                vColor = clamp(aColor * uBrightness, 0.0, 1.0);
            }
        """
        private const val FRAGMENT_SHADER = """
            precision mediump float;
            varying vec3 vColor;
            void main() {
                gl_FragColor = vec4(vColor, 1.0);
            }
        """
    }
}

private data class Point3(val x: Float, val y: Float, val z: Float)
private data class Color3(val red: Float, val green: Float, val blue: Float)

private class MeshBuilder {
    private val vertices = ArrayList<Float>(80_000)

    fun addQuad(a: Point3, b: Point3, c: Point3, d: Point3, color: Color3) {
        addTriangle(a, b, c, color)
        addTriangle(a, c, d, color)
    }

    fun addTriangle(a: Point3, b: Point3, c: Point3, color: Color3) {
        addVertex(a, color)
        addVertex(b, color)
        addVertex(c, color)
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

    fun toFloatArray(): FloatArray = vertices.toFloatArray()

    private fun addVertex(point: Point3, color: Color3) {
        vertices.add(point.x)
        vertices.add(point.y)
        vertices.add(point.z)
        vertices.add(color.red)
        vertices.add(color.green)
        vertices.add(color.blue)
    }

    private fun point(radius: Float, y: Float, angle: Double) =
        Point3(cos(angle).toFloat() * radius, y, sin(angle).toFloat() * radius)
}

private fun rgb(value: Int): Color3 = Color3(
    ((value shr 16) and 0xFF) / 255f,
    ((value shr 8) and 0xFF) / 255f,
    (value and 0xFF) / 255f
)

private fun shade(color: Color3, factor: Float) = Color3(
    (color.red * factor).coerceAtMost(1f),
    (color.green * factor).coerceAtMost(1f),
    (color.blue * factor).coerceAtMost(1f)
)
