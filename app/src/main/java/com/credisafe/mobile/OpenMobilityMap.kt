package com.credisafe.mobile

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.credisafe.mobile.domain.LatLngPoint
import org.maplibre.android.MapLibre
import org.maplibre.android.annotations.MarkerOptions
import org.maplibre.android.annotations.PolylineOptions
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapView

/**
 * Keyless native map used as a visual aid. It loads its style once per MapView,
 * redraws only after the style is ready, reports failed tile/style loads, and
 * exposes a retry action rather than leaving a silent blank rectangle.
 */
@Composable
fun OpenMobilityMap(
    route: List<LatLngPoint>,
    modifier: Modifier = Modifier,
    onMapState: (String) -> Unit = {},
) {
    val context = LocalContext.current
    val latestRoute = rememberUpdatedState(route)
    val latestOnMapState = rememberUpdatedState(onMapState)
    val mapStatus = remember { mutableStateOf("Loading map…") }
    val mapError = remember { mutableStateOf<String?>(null) }
    val mapRef = remember { mutableStateOf<MapLibreMap?>(null) }
    val styleStarted = remember { mutableStateOf(false) }
    val styleLoaded = remember { mutableStateOf(false) }
    val lastRouteKey = remember { mutableStateOf("") }

    val mapView = remember {
        MapLibre.getInstance(context.applicationContext)
        MapView(context).also { it.onCreate(null) }
    }

    val failedListener = remember(mapView) {
        MapView.OnDidFailLoadingMapListener { errorMessage ->
            styleLoaded.value = false
            val message = errorMessage.take(140).ifBlank { "Map tiles could not be loaded." }
            mapError.value = message
            mapStatus.value = "Map unavailable"
            latestOnMapState.value("Map unavailable")
        }
    }

    DisposableEffect(mapView) {
        mapView.addOnDidFailLoadingMapListener(failedListener)
        mapView.onStart()
        mapView.onResume()
        onDispose {
            mapView.removeOnDidFailLoadingMapListener(failedListener)
            mapView.onPause()
            mapView.onStop()
            mapView.onDestroy()
            mapRef.value = null
            styleLoaded.value = false
            styleStarted.value = false
        }
    }

    Box(modifier) {
        AndroidView(
            factory = { mapView },
            modifier = Modifier.fillMaxSize(),
            update = { view ->
                view.getMapAsync { map ->
                    mapRef.value = map
                    map.uiSettings.isCompassEnabled = true
                    map.uiSettings.isTiltGesturesEnabled = false
                    map.uiSettings.isRotateGesturesEnabled = true
                    map.uiSettings.isScrollGesturesEnabled = true
                    map.uiSettings.isZoomGesturesEnabled = true

                    fun renderLatestRoute() {
                        val points = latestRoute.value.map { LatLng(it.lat, it.lng) }
                        val routeKey = if (points.isEmpty()) "" else {
                            "${points.size}:${points.first().latitude},${points.first().longitude}:${points.last().latitude},${points.last().longitude}"
                        }
                        if (routeKey == lastRouteKey.value) return
                        lastRouteKey.value = routeKey
                        map.clear()
                        if (points.isEmpty()) {
                            map.animateCamera(CameraUpdateFactory.newLatLngZoom(LatLng(22.5, 78.9), 4.7), 450)
                            return
                        }
                        if (points.size >= 2) {
                            map.addPolyline(
                                PolylineOptions()
                                    .addAll(points)
                                    .color(android.graphics.Color.rgb(0, 230, 118))
                                    .width(7f),
                            )
                        } else {
                            map.addMarker(MarkerOptions().position(points.last()).title("Journey start"))
                        }
                        map.animateCamera(
                            CameraUpdateFactory.newLatLngZoom(points.last(), 15.0),
                            450,
                        )
                    }

                    if (styleLoaded.value) {
                        renderLatestRoute()
                    } else if (!styleStarted.value) {
                        styleStarted.value = true
                        mapStatus.value = "Loading map style…"
                        latestOnMapState.value("Loading map…")
                        map.setStyle(BuildConfig.MAP_STYLE_URL) {
                            styleLoaded.value = true
                            mapError.value = null
                            lastRouteKey.value = "__initial__"
                            map.animateCamera(CameraUpdateFactory.newLatLngZoom(LatLng(22.5, 78.9), 4.7), 450)
                            mapStatus.value = "Map ready"
                            latestOnMapState.value("Map ready")
                            lastRouteKey.value = ""
                            renderLatestRoute()
                        }
                    }
                }
            },
        )

        if (mapError.value == null && !styleLoaded.value) {
            Text(
                mapStatus.value,
                modifier = Modifier.align(Alignment.TopStart).padding(10.dp),
                color = Color.White,
            )
        }

        mapError.value?.let { message ->
            Column(
                modifier = Modifier.align(Alignment.Center).padding(14.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text("Map could not load", color = Color.White)
                Text(message, color = Color.White)
                Button(onClick = {
                    mapError.value = null
                    mapStatus.value = "Retrying map…"
                    styleStarted.value = false
                    styleLoaded.value = false
                    lastRouteKey.value = ""
                    latestOnMapState.value("Retrying map…")
                }) {
                    Text("Retry map")
                }
            }
        }
    }
}
