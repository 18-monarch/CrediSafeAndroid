package com.credisafe.mobile

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountCircle
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.credisafe.mobile.data.AuthManager
import com.credisafe.mobile.data.CrediSafeDb
import com.credisafe.mobile.data.api.AccountMeResponse
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val CREDISAFE_WEBSITE_LINK_URL = "https://credi-safe.vercel.app/app/link"

@Composable
internal fun AccountStatusCard(
    auth: AuthManager,
    userId: String?,
    syncRevision: Int,
) {
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val db = remember { CrediSafeDb(context.applicationContext) }

    var account by remember(userId) { mutableStateOf<AccountMeResponse?>(null) }
    var loading by remember(userId) { mutableStateOf(true) }
    var error by remember(userId) { mutableStateOf<String?>(null) }
    var refreshRevision by remember { mutableIntStateOf(0) }
    var pendingUploads by remember(userId) { mutableIntStateOf(0) }

    LaunchedEffect(userId, refreshRevision) {
        account = null
        error = null
        if (userId.isNullOrBlank()) {
            loading = false
            error = "Sign in to view your CrediSafe account."
        } else {
            loading = true
            val result = auth.getAccountSummary()
            result.onSuccess { account = it }
                .onFailure { error = it.message ?: "Account status could not be verified." }
            loading = false
        }
    }

    LaunchedEffect(userId, syncRevision) {
        pendingUploads = withContext(Dispatchers.IO) {
            userId?.let { db.getPendingTrips(it).size } ?: 0
        }
    }

    fun openWebsite() {
        runCatching {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(CREDISAFE_WEBSITE_LINK_URL)))
        }
    }

    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
    ) {
        Column(
            modifier = Modifier.padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(11.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    Icons.Default.AccountCircle,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(26.dp),
                )
                Spacer(Modifier.size(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(
                        "ACCOUNT & WEBSITE CONNECTION",
                        color = MaterialTheme.colorScheme.primary,
                        fontSize = 9.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 1.1.sp,
                    )
                    Text(
                        "Your CrediSafe identity",
                        color = MaterialTheme.colorScheme.onSurface,
                        fontSize = 17.sp,
                        fontWeight = FontWeight.Bold,
                    )
                }
                IconButton(onClick = { refreshRevision++ }, enabled = !loading && userId != null) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh account status")
                }
            }

            when {
                loading -> {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.size(17.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.size(10.dp))
                        Text("Verifying your signed-in account…", color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.sp)
                    }
                }
                account != null -> {
                    val identity = account!!.account
                    val website = account!!.website
                    Text(
                        if (identity.accountType == "GUEST") "Guest driver" else identity.name?.takeIf { it.isNotBlank() } ?: "CrediSafe driver",
                        color = MaterialTheme.colorScheme.onSurface,
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Bold,
                    )
                    identity.email?.takeIf { it.isNotBlank() }?.let {
                        Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.sp)
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        StatusPill(
                            label = "SESSION VERIFIED",
                            foreground = MaterialTheme.colorScheme.primary,
                        )
                        StatusPill(
                            label = if (website.linked) "WEBSITE CONNECTED" else "WEBSITE NOT LINKED",
                            foreground = if (website.linked) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.tertiary,
                        )
                    }

                    AccountInfoLine("Installed app", BuildConfig.VERSION_NAME)
                    AccountInfoLine("Account type", identity.accountType.lowercase().replaceFirstChar { it.uppercase() })
                    AccountInfoLine("Account status", identity.status.lowercase().replaceFirstChar { it.uppercase() })
                    AccountInfoLine("Created on", formatAccountTime(identity.createdAt))
                    AccountInfoLine("Account ID", identity.id, trailing = {
                        IconButton(onClick = { clipboard.setText(AnnotatedString(identity.id)) }, modifier = Modifier.size(30.dp)) {
                            Icon(Icons.Default.ContentCopy, contentDescription = "Copy account ID", modifier = Modifier.size(16.dp))
                        }
                    })

                    Spacer(Modifier.height(2.dp))
                    Text("WEBSITE ACCOUNT", color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 9.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
                    if (website.linked) {
                        AccountInfoLine("Connection", "Active")
                        AccountInfoLine("Linked on", formatAccountTime(website.linkedAt))
                        AccountInfoLine("Website vehicles imported", website.importedVehicleCount.toString())
                    } else {
                        Text(
                            "This Android account is not linked to a website account yet. Open the secure linking page and sign in to both accounts there.",
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            fontSize = 12.sp,
                            lineHeight = 18.sp,
                        )
                    }

                    Spacer(Modifier.height(2.dp))
                    Text("SYNC & SERVER", color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 9.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
                    AccountInfoLine("Backend session", "Verified")
                    AccountInfoLine("Pending trip uploads", pendingUploads.toString())
                    AccountInfoLine("Last checked", formatAccountTime(account!!.checkedAt))
                    Text(
                        "Your phone keeps trip evidence locally. Only the CrediSafe backend can confirm trips and award XP or reward points.",
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        fontSize = 11.sp,
                        lineHeight = 16.sp,
                    )

                    Button(
                        onClick = ::openWebsite,
                        modifier = Modifier.fillMaxWidth(),
                        colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary),
                    ) {
                        Icon(Icons.Default.Link, contentDescription = null)
                        Spacer(Modifier.size(7.dp))
                        Text(if (website.linked) "Open website account" else "Open website to link")
                    }
                }
                else -> {
                    StatusPill(
                        label = "STATUS NOT VERIFIED",
                        foreground = MaterialTheme.colorScheme.tertiary,
                    )
                    Text(
                        error ?: "CrediSafe could not verify your account right now.",
                        color = MaterialTheme.colorScheme.onSurface,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                    )
                    Text(
                        "This does not mean your website account is disconnected. The app will show the real link status after the server can be reached.",
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        fontSize = 11.sp,
                        lineHeight = 16.sp,
                    )
                    userId?.let { savedId ->
                        AccountInfoLine("Last saved account ID", savedId, trailing = {
                            IconButton(onClick = { clipboard.setText(AnnotatedString(savedId)) }, modifier = Modifier.size(30.dp)) {
                                Icon(Icons.Default.ContentCopy, contentDescription = "Copy saved account ID", modifier = Modifier.size(16.dp))
                            }
                        })
                    }
                    AccountInfoLine("Pending trip uploads", pendingUploads.toString())
                    OutlinedButton(
                        onClick = { refreshRevision++ },
                        modifier = Modifier.fillMaxWidth(),
                        enabled = userId != null,
                    ) {
                        Icon(Icons.Default.Refresh, contentDescription = null)
                        Spacer(Modifier.size(7.dp))
                        Text("Retry verification")
                    }
                }
            }
        }
    }
}

@Composable
private fun StatusPill(label: String, foreground: androidx.compose.ui.graphics.Color) {
    Text(
        label,
        color = foreground,
        fontSize = 8.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 0.3.sp,
        modifier = Modifier
            .background(foreground.copy(alpha = 0.10f), CircleShape)
            .padding(horizontal = 9.dp, vertical = 6.dp),
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

@Composable
private fun AccountInfoLine(
    label: String,
    value: String,
    trailing: (@Composable () -> Unit)? = null,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 11.sp)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                value,
                color = MaterialTheme.colorScheme.onSurface,
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            trailing?.invoke()
        }
    }
}

private fun formatAccountTime(value: String?): String {
    if (value.isNullOrBlank()) return "Not available"
    return runCatching {
        DateTimeFormatter.ofPattern("dd MMM yyyy, HH:mm", Locale.getDefault())
            .withZone(ZoneId.systemDefault())
            .format(Instant.parse(value))
    }.getOrDefault(value)
}
