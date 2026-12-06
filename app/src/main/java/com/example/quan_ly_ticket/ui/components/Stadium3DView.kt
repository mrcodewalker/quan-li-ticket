package com.example.quan_ly_ticket.ui.components

import android.animation.ValueAnimator
import android.content.Context
import android.opengl.EGL14.EGL_OPENGL_ES2_BIT
import android.opengl.GLES20
import android.opengl.GLSurfaceView
import android.opengl.Matrix
import android.os.Build
import android.os.SystemClock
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
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import javax.microedition.khronos.egl.EGL10
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.egl.EGLDisplay
import javax.microedition.khronos.opengles.GL10
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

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
            .onGloballyPositioned { coordinates ->
                val bounds = coordinates.boundsInWindow()
                currentView.value?.isStageVisible = bounds.width > 0f && bounds.height > 0f
            }
    )
}

private class StadiumSurfaceView(context: Context) : GLSurfaceView(context) {
    private val stadiumRenderer = StadiumRenderer()
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private val stopSmoothRendering = Runnable { renderMode = RENDERMODE_WHEN_DIRTY }
    private var resumed = false
    private val animateLights = object : Runnable {
        override fun run() {
            requestRender()
            postDelayed(this, 50L)
        }
    }
    private val scaleDetector = ScaleGestureDetector(context, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
        override fun onScaleBegin(detector: ScaleGestureDetector): Boolean {
            parent?.requestDisallowInterceptTouchEvent(true)
            return true
        }

        override fun onScale(detector: ScaleGestureDetector): Boolean {
            stadiumRenderer.zoomBy(detector.scaleFactor)
            requestRender()
            return true
        }
    })

    private var downX = 0f
    private var downY = 0f
    private var previousX = 0f
    private var dragged = false
    private var scaling = false

    var isStageVisible = false
        set(value) {
            if (field == value) return
            field = value
            updateLightFrames()
        }
    var onSeatTap: (String, String, StadiumSeatStatus) -> Unit = { _, _, _ -> }
    var selectedZoneCode: String
        get() = stadiumRenderer.selectedZoneCode
        set(value) {
            if (stadiumRenderer.selectedZoneCode == value) return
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
        setEGLConfigChooser(::chooseStadiumConfig)
        setRenderer(stadiumRenderer)
        renderMode = RENDERMODE_WHEN_DIRTY
        isClickable = true
        contentDescription = "Sân khấu 3D 360 độ. Kéo ngang để xoay, chụm hai ngón để thu phóng, chạm ghế để chọn."
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        stadiumRenderer.lightsAnimated = Build.VERSION.SDK_INT < 26 || ValueAnimator.areAnimatorsEnabled()
        updateLightFrames()
        requestRender()
    }

    override fun onPause() {
        resumed = false
        updateLightFrames()
        removeCallbacks(stopSmoothRendering)
        renderMode = RENDERMODE_WHEN_DIRTY
        super.onPause()
    }

    private fun updateLightFrames() {
        removeCallbacks(animateLights)
        if (resumed && isStageVisible && stadiumRenderer.lightsAnimated) post(animateLights)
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
                    val offsetX = abs(event.x - downX)
                    if (dragged || (offsetX > touchSlop && offsetX > abs(event.y - downY))) {
                        if (!dragged) startSmoothRendering()
                        dragged = true
                        parent?.requestDisallowInterceptTouchEvent(true)
                        stadiumRenderer.rotateCameraBy(-dx * 0.32f)
                        requestRender()
                    }
                    previousX = event.x
                }
            }
            MotionEvent.ACTION_UP -> {
                val wasAnimating = dragged || scaling || scaleDetector.isInProgress
                if (!dragged && !scaling && abs(event.x - downX) <= touchSlop && abs(event.y - downY) <= touchSlop) {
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

private fun chooseStadiumConfig(egl: EGL10, display: EGLDisplay): EGLConfig {
    val result = arrayOfNulls<EGLConfig>(1)
    val count = IntArray(1)
    for ((depth, samples) in listOf(24 to 4, 24 to 0, 16 to 0)) {
        val attributes = intArrayOf(
            EGL10.EGL_SURFACE_TYPE, EGL10.EGL_WINDOW_BIT,
            EGL10.EGL_RENDERABLE_TYPE, EGL_OPENGL_ES2_BIT,
            EGL10.EGL_RED_SIZE, if (depth == 24) 8 else 5,
            EGL10.EGL_GREEN_SIZE, if (depth == 24) 8 else 6,
            EGL10.EGL_BLUE_SIZE, if (depth == 24) 8 else 5,
            EGL10.EGL_DEPTH_SIZE, depth,
            EGL10.EGL_SAMPLE_BUFFERS, if (samples > 0) 1 else 0,
            EGL10.EGL_SAMPLES, samples,
            EGL10.EGL_NONE
        )
        if (egl.eglChooseConfig(display, attributes, result, result.size, count) && count[0] > 0) {
            return checkNotNull(result[0])
        }
    }
    error("No OpenGL ES 2 window configuration found for the stage")
}

private class StadiumRenderer : GLSurfaceView.Renderer {
    @Volatile var selectedZoneCode = "VIP-A"
    @Volatile var lightsAnimated = false
    @Volatile private var targetCameraYaw = 24f
    @Volatile private var cameraDistance = 17f
    @Volatile var seats: List<StadiumSeat> = emptyList()
        private set

    private var cameraYaw = 24f
    private var program = 0
    private var positionHandle = 0
    private var colorHandle = 0
    private var matrixHandle = 0
    private var brightnessHandle = 0
    private var width = 1
    private var height = 1
    private var aspectDistanceScale = 1f
    private var projectionChanged = true
    private var drawnYaw = Float.NaN
    private var drawnDistance = Float.NaN
    private val projection = FloatArray(16)
    private val view = FloatArray(16)
    private val viewProjection = FloatArray(16)
    private lateinit var floorMesh: SceneMesh
    private lateinit var stage: StadiumStageMesh
    private lateinit var stageMesh: SceneMesh
    private lateinit var lightMesh: SceneMesh
    private lateinit var beamMesh: SceneMesh
    private lateinit var terraces: Map<String, SceneMesh>
    private var builtSeats: List<StadiumSeat>? = null
    private var seatPoses: List<StadiumSeatPose> = emptyList()
    private var chairs: StadiumChairMesh? = null
    private var chairMesh: SceneMesh? = null
    @Volatile private var pickFrame: SeatPickFrame? = null

    fun updateSeats(value: List<StadiumSeat>): Boolean {
        if (seats == value) return false
        seats = value.toList()
        return true
    }

    fun rotateCameraBy(deltaDegrees: Float) {
        targetCameraYaw = ((targetCameraYaw + deltaDegrees) % 360f + 360f) % 360f
    }

    fun zoomBy(scale: Float) {
        cameraDistance = (cameraDistance / scale).coerceIn(8.8f, MAX_CAMERA_DISTANCE)
    }

    fun hitSeat(x: Float, y: Float): StadiumSeat? {
        val picked = pickFrame?.hitSeat(x, y) ?: return null
        return seats.firstOrNull { it.zoneCode == picked.zoneCode && it.number == picked.number }
    }

    override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
        GLES20.glClearColor(0.025f, 0.038f, 0.066f, 1f)
        GLES20.glEnable(GLES20.GL_DEPTH_TEST)
        program = createProgram(VERTEX_SHADER, FRAGMENT_SHADER)
        positionHandle = GLES20.glGetAttribLocation(program, "aPosition")
        colorHandle = GLES20.glGetAttribLocation(program, "aColor")
        matrixHandle = GLES20.glGetUniformLocation(program, "uMvp")
        brightnessHandle = GLES20.glGetUniformLocation(program, "uBrightness")

        floorMesh = createMesh(buildStadiumArenaFloor())
        stage = buildStadiumStageMesh()
        stageMesh = createMesh(stage.structure)
        lightMesh = createMesh(stage.lights)
        beamMesh = createMesh(stage.beams)
        terraces = buildStadiumTerraces().mapValues { (_, data) -> createMesh(data) }
        builtSeats = null
    }

    override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
        this.width = width.coerceAtLeast(1)
        this.height = height.coerceAtLeast(1)
        GLES20.glViewport(0, 0, this.width, this.height)
        val aspect = this.width.toFloat() / this.height
        aspectDistanceScale = maxOf(1f, 1.25f / aspect)
        val far = maxOf(42f, MAX_CAMERA_DISTANCE * aspectDistanceScale + 12f)
        Matrix.perspectiveM(projection, 0, 42f, aspect, 0.65f * aspectDistanceScale, far)
        // The near rim projects lower and larger than the far rim. Lift the framing to fit both.
        projection[9] = -0.14f
        projectionChanged = true
    }

    override fun onDrawFrame(gl: GL10?) {
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT or GLES20.GL_DEPTH_BUFFER_BIT)
        val cameraMoved = updateCamera()
        val chairsChanged = rebuildChairsIfNeeded()
        if (cameraMoved || chairsChanged) {
            val inverse = FloatArray(16)
            val drawnChairs = chairs
            pickFrame = if (drawnChairs != null && Matrix.invertM(inverse, 0, viewProjection, 0)) {
                SeatPickFrame(inverse, width, height, seatPoses, drawnChairs, stage.structure)
            } else {
                null
            }
        }

        GLES20.glUseProgram(program)
        GLES20.glUniformMatrix4fv(matrixHandle, 1, false, viewProjection, 0)
        GLES20.glEnableVertexAttribArray(positionHandle)
        GLES20.glEnableVertexAttribArray(colorHandle)
        drawMesh(floorMesh, 1f)
        terraces.forEach { (code, mesh) -> drawMesh(mesh, if (code == selectedZoneCode) 1.25f else 0.78f) }
        drawMesh(stageMesh, 1f)
        chairMesh?.let { drawMesh(it, 1f) }

        val phase = if (lightsAnimated) {
            sin((SystemClock.uptimeMillis() % 5_600L) * (2.0 * Math.PI / 5_600L)).toFloat()
        } else {
            0f
        }
        drawMesh(lightMesh, 1.03f + phase * 0.17f)

        GLES20.glEnable(GLES20.GL_BLEND)
        GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE)
        GLES20.glDepthMask(false)
        drawMesh(beamMesh, 0.74f + phase * 0.23f)
        GLES20.glDepthMask(true)
        GLES20.glDisable(GLES20.GL_BLEND)
    }

    private fun updateCamera(): Boolean {
        val targetYaw = targetCameraYaw
        val yawDifference = ((targetYaw - cameraYaw + 540f) % 360f) - 180f
        cameraYaw = if (abs(yawDifference) < 0.08f) {
            targetYaw
        } else {
            (cameraYaw + yawDifference * 0.35f + 360f) % 360f
        }
        val distance = cameraDistance * aspectDistanceScale
        if (!projectionChanged && drawnYaw == cameraYaw && drawnDistance == distance) return false

        val yaw = Math.toRadians(cameraYaw.toDouble())
        val horizontalDistance = distance * 0.69f
        val eyeX = sin(yaw).toFloat() * horizontalDistance
        val eyeZ = cos(yaw).toFloat() * horizontalDistance
        val targetY = 0.68f
        Matrix.setLookAtM(view, 0, eyeX, targetY + distance * 0.72f, eyeZ, 0f, targetY, 0f, 0f, 1f, 0f)
        Matrix.multiplyMM(viewProjection, 0, projection, 0, view, 0)
        drawnYaw = cameraYaw
        drawnDistance = distance
        projectionChanged = false
        return true
    }

    private fun rebuildChairsIfNeeded(): Boolean {
        val currentSeats = seats
        if (currentSeats === builtSeats) return false
        seatPoses = layoutStadiumSeats(currentSeats)
        chairs = if (seatPoses.isEmpty()) null else buildStadiumChairs(seatPoses)
        chairMesh = chairs?.let { createMesh(it.vertices) }
        builtSeats = currentSeats
        return true
    }

    private fun drawMesh(mesh: SceneMesh, brightness: Float) {
        GLES20.glUniform1f(brightnessHandle, brightness)
        mesh.vertices.position(0)
        GLES20.glVertexAttribPointer(positionHandle, 3, GLES20.GL_FLOAT, false, FLOAT_STRIDE, mesh.vertices)
        mesh.vertices.position(3)
        GLES20.glVertexAttribPointer(colorHandle, 3, GLES20.GL_FLOAT, false, FLOAT_STRIDE, mesh.vertices)
        GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, mesh.vertexCount)
    }

    private fun createProgram(vertexSource: String, fragmentSource: String): Int {
        val vertexShader = compileShader(GLES20.GL_VERTEX_SHADER, vertexSource)
        val fragmentShader = compileShader(GLES20.GL_FRAGMENT_SHADER, fragmentSource)
        return GLES20.glCreateProgram().also { value ->
            GLES20.glAttachShader(value, vertexShader)
            GLES20.glAttachShader(value, fragmentShader)
            GLES20.glLinkProgram(value)
            GLES20.glDeleteShader(vertexShader)
            GLES20.glDeleteShader(fragmentShader)
        }
    }

    private fun compileShader(type: Int, source: String): Int = GLES20.glCreateShader(type).also { shader ->
        GLES20.glShaderSource(shader, source)
        GLES20.glCompileShader(shader)
    }

    private fun createMesh(data: FloatArray): SceneMesh {
        val buffer = ByteBuffer.allocateDirect(data.size * Float.SIZE_BYTES)
            .order(ByteOrder.nativeOrder())
            .asFloatBuffer()
        buffer.put(data)
        buffer.position(0)
        return SceneMesh(buffer, data.size / FLOATS_PER_VERTEX)
    }

    private data class SceneMesh(val vertices: FloatBuffer, val vertexCount: Int)

    companion object {
        private const val MAX_CAMERA_DISTANCE = 23f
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

private class SeatPickFrame(
    private val inverseViewProjection: FloatArray,
    private val width: Int,
    private val height: Int,
    private val poses: List<StadiumSeatPose>,
    private val chairs: StadiumChairMesh,
    private val stageVertices: FloatArray
) {
    fun hitSeat(x: Float, y: Float): StadiumSeat? {
        val ndcX = x * 2f / width - 1f
        val ndcY = 1f - y * 2f / height
        val near = unproject(ndcX, ndcY, -1f)
        val ray = SeatRay(near, unproject(ndcX, ndcY, 1f) - near)
        val stageDistance = if (ray.boxDistance(-2f, 2f, 0f, 2.15f, -2f, 2f) < Float.POSITIVE_INFINITY) {
            ray.meshDistance(stageVertices)
        } else {
            Float.POSITIVE_INFINITY
        }

        return findChair(ray, stageDistance, 0f)?.seat
            ?: findChair(ray, stageDistance, 0.055f)?.seat
    }

    private fun findChair(ray: SeatRay, maxDistance: Float, padding: Float): StadiumSeatPose? {
        var closest: StadiumSeatPose? = null
        var closestDistance = maxDistance
        for ((index, pose) in poses.withIndex()) {
            val cosine = cos(pose.angle)
            val sine = sin(pose.angle)
            val origin = ray.origin - Point3(pose.x, pose.y, pose.z)
            val direction = ray.direction
            val localRay = SeatRay(
                Point3(origin.x * cosine - origin.z * sine, origin.y, origin.x * sine + origin.z * cosine),
                Point3(direction.x * cosine - direction.z * sine, direction.y, direction.x * sine + direction.z * cosine)
            )
            val halfWidth = pose.width / 2f + padding
            val halfDepth = 0.12f + padding
            val boxDistance = localRay.boxDistance(-halfWidth, halfWidth, 0f, 0.23f, -halfDepth, halfDepth)
            if (boxDistance >= closestDistance) continue
            val distance = if (padding > 0f) {
                boxDistance
            } else {
                ray.meshDistance(chairs.vertices, chairs.offsets[index], chairs.offsets[index + 1])
            }
            if (distance < closestDistance) {
                closestDistance = distance
                closest = pose
            }
        }
        return closest
    }

    private fun unproject(x: Float, y: Float, z: Float): Point3 {
        val result = FloatArray(4)
        Matrix.multiplyMV(result, 0, inverseViewProjection, 0, floatArrayOf(x, y, z, 1f), 0)
        return Point3(result[0] / result[3], result[1] / result[3], result[2] / result[3])
    }
}

private data class SeatRay(val origin: Point3, val direction: Point3) {
    fun boxDistance(minX: Float, maxX: Float, minY: Float, maxY: Float, minZ: Float, maxZ: Float): Float {
        var enter = 0f
        var exit = 1f
        fun clip(min: Float, max: Float, position: Float, direction: Float): Boolean {
            if (abs(direction) < 0.000001f) return position in min..max
            val a = (min - position) / direction
            val b = (max - position) / direction
            enter = maxOf(enter, minOf(a, b))
            exit = minOf(exit, maxOf(a, b))
            return enter <= exit
        }

        return if (clip(minX, maxX, origin.x, direction.x) &&
            clip(minY, maxY, origin.y, direction.y) &&
            clip(minZ, maxZ, origin.z, direction.z)
        ) enter else Float.POSITIVE_INFINITY
    }

    fun meshDistance(vertices: FloatArray, start: Int = 0, end: Int = vertices.size): Float {
        var closest = Float.POSITIVE_INFINITY
        fun point(i: Int) = Point3(vertices[i], vertices[i + 1], vertices[i + 2])
        for (i in start until end step FLOATS_PER_VERTEX * 3) {
            val a = point(i)
            val ab = point(i + FLOATS_PER_VERTEX) - a
            val ac = point(i + FLOATS_PER_VERTEX * 2) - a
            val perpendicular = direction.cross(ac)
            val determinant = ab dot perpendicular
            if (abs(determinant) < 0.000001f) continue

            val offset = origin - a
            val u = (offset dot perpendicular) / determinant
            if (u !in 0f..1f) continue
            val normal = offset.cross(ab)
            val v = (direction dot normal) / determinant
            if (v < 0f || u + v > 1f) continue
            val distance = (ac dot normal) / determinant
            if (distance in 0f..1f && distance < closest) closest = distance
        }
        return closest
    }
}

private operator fun Point3.minus(other: Point3) = Point3(x - other.x, y - other.y, z - other.z)
private infix fun Point3.dot(other: Point3) = x * other.x + y * other.y + z * other.z
private fun Point3.cross(other: Point3) =
    Point3(y * other.z - z * other.y, z * other.x - x * other.z, x * other.y - y * other.x)
