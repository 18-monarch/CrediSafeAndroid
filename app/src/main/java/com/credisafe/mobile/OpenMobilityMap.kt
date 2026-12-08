package com.credisafe.mobile

import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import com.credisafe.mobile.domain.LatLngPoint
import org.maplibre.android.MapLibre
import org.maplibre.android.annotations.PolylineOptions
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapView

private tailrec fun Context.findLifecycleOwner(): LifecycleOwner? {
    if (this is LifecycleOwner) return this
    return (this as? ContextWrapper)?.baseContext?.findLifecycleOwner()
}

/**
 * Native OpenFreeMap/MapLibre route view. The style is requested once per MapView:
 * Compose updates arrive for every GPS sample, so starting a second style request
 * while the first is still loading can continually restart map initialization.
 */
@Composable
fun OpenMobilityMap(
    route: List<LatLngPoint>,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val lifecycleOwner = remember(context) { context.findLifecycleOwner() }
    val mapView = remember {
        MapLibre.getInstance(context)
        MapView(context).also { it.onCreate(null) }
    }
    var styleLoadRequested by remember(mapView) { mutableStateOf(false) }
    var styleLoaded by remember(mapView) { mutableStateOf(false) }
    var loadError by remember(mapView) { mutableStateOf<String?>(null) }

    DisposableEffect(mapView, lifecycleOwner) {
        var destroyed = false
        val failureListener = MapView.OnDidFailLoadingMapListener { message ->
            styleLoaded = false
            styleLoadRequested = false
            loadError = message.take(180).ifBlank { "Map tiles could not be loaded." }
        }
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> mapView.onStart()
                Lifecycle.Event.ON_RESUME -> mapView.onResume()
                Lifecycle.Event.ON_PAUSE -> mapView.onPause()
                Lifecycle.Event.ON_STOP -> mapView.onStop()
                Lifecycle.Event.ON_LOW_MEMORY -> mapView.onLowMemory()
                Lifecycle.Event.ON_DESTROY -> {
                    if (!destroyed) {
                        destroyed = true
                        mapView.onPause()
                        mapView.onStop()
                        mapView.onDestroy()
                    }
                }
                else -> Unit
            }
        }

        mapView.addOnDidFailLoadingMapListener(failureListener)
        if (lifecycleOwner != null) {
            lifecycleOwner.lifecycle.addObserver(observer)
        } else {
            mapView.onStart()
            mapView.onResume()
        }

        onDispose {
            if (lifecycleOwner != null) lifecycleOwner.lifecycle.removeObserver(observer)
            mapView.removeOnDidFailLoadingMapListener(failureListener)
            if (!destroyed) {
                mapView.onPause()
                mapView.onStop()
                mapView.onDestroy()
                destroyed = true
            }
        }
    }

    Box(modifier) {
        AndroidView(
            factory = { mapView },
            modifier = Modifier.fillMaxSize(),
            update = { view ->
                view.getMapAsync { map ->
                    fun renderRoute() {
                        val points = route.map { LatLng(it.lat, it.lng) }
                        if (points.isEmpty()) return
                        map.clear()
                        if (points.size >= 2) {
                            map.addPolyline(
                                PolylineOptions()
                                    .addAll(points)
                                    .color(android.graphics.Color.rgb(0, 230, 118))
                                    .width(7f),
                            )
                        }
                        map.easeCamera(
                            CameraUpdateFactory.newLatLngZoom(points.last(), 15.0),
                            500,
                        )
                    }

                    map.uiSettings.isCompassEnabled = false
                    map.uiSettings.isTiltGesturesEnabled = false

                    if (styleLoaded && map.style != null) {
                        renderRoute()
                    } else if (!styleLoadRequested && loadError == null) {
                        styleLoadRequested = true
                        try {
                            map.setStyle(BuildConfig.MAP_STYLE_URL) {
                                styleLoaded = true
                                loadError = null
                                renderRoute()
                            }
                        } catch (error: Exception) {
                            styleLoadRequested = false
                            loadError = error.message?.take(180) ?: "Map style could not be opened."
                        }
                    }
                }
            },
        )

        if (!styleLoaded) {
            Column(
                modifier = Modifier
                    .align(Alignment.Center)
                    .background(Color(0xEE0D172E))
                    .padding(16.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(
                    if (loadError == null) "Loading live map…" else "Map temporarily unavailable",
                    color = Color.White,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 13.sp,
                )
                if (loadError != null) {
                    Text(
                        loadError.orEmpty(),
                        color = Color(0xFF9EACC0),
                        fontSize = 10.sp,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                    Button(
                        onClick = {
                            loadError = null
                            styleLoadRequested = false
                        },
                        modifier = Modifier.padding(top = 10.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = Color(0xFF00E676),
                            contentColor = Color(0xFF050B18),
                        ),
                    ) {
                        Text("Retry map")
                    }
                }
            }
        }
    }
}
