package com.credisafe.mobile

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import com.credisafe.mobile.domain.LatLngPoint
import org.maplibre.android.MapLibre
import org.maplibre.android.annotations.PolylineOptions
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapView

/**
 * Native route map. Request the style once per MapView; frequent telemetry
 * recompositions only redraw the route and never restart style loading.
 */
@Composable
fun OpenMobilityMap(
    route: List<LatLngPoint>,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val latestRoute by rememberUpdatedState(route)
    val styleRequested = remember { mutableStateOf(false) }
    val styleReady = remember { mutableStateOf(false) }
    val mapView = remember {
        MapLibre.getInstance(context)
        MapView(context).also { it.onCreate(null) }
    }

    DisposableEffect(mapView) {
        mapView.onStart()
        mapView.onResume()
        onDispose {
            mapView.onPause()
            mapView.onStop()
            mapView.onDestroy()
        }
    }

    AndroidView(
        factory = { view ->
            view.getMapAsync { map ->
                map.uiSettings.isCompassEnabled = true
                map.uiSettings.isTiltGesturesEnabled = false
                map.uiSettings.isAttributionEnabled = true
                if (!styleRequested.value) {
                    styleRequested.value = true
                    map.setStyle(BuildConfig.MAP_STYLE_URL) {
                        styleReady.value = true
                        renderCrediSafeRoute(map, latestRoute)
                    }
                }
            }
            view
        },
        modifier = modifier,
        update = { view ->
            if (styleReady.value) {
                view.getMapAsync { map -> renderCrediSafeRoute(map, latestRoute) }
            }
        },
    )
}

private fun renderCrediSafeRoute(
    map: org.maplibre.android.maps.MapLibreMap,
    route: List<LatLngPoint>,
) {
    val points = route.map { LatLng(it.lat, it.lng) }
    map.clear()
    if (points.isEmpty()) {
        map.easeCamera(
            CameraUpdateFactory.newLatLngZoom(LatLng(20.5937, 78.9629), 4.5),
            400,
        )
        return
    }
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
        450,
    )
}
