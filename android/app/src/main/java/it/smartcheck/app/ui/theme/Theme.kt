package it.smartcheck.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val ScBgChassis = Color(0xFF08090C)
val ScSurface = Color(0xFF111318)
val ScSurface2 = Color(0xFF171A21)
val ScInset = Color(0xFF0B0D11)
val ScBorder = Color(0xFF282D38)
val ScAccent = Color(0xFFC8FF00)
val ScAccentFg = Color(0xFF08090C)
val ScCyan = Color(0xFF00E5FF)
val ScEmerald = Color(0xFF10E988)
val ScAmber = Color(0xFFFF9F0A)
val ScRed = Color(0xFFFF3B30)
val ScViolet = Color(0xFFA855F7)
val ScTextPrimary = Color(0xFFF4F6FA)
val ScTextSub = Color(0xFF9AA3B2)

// Palette dedicata Emergenza / Prova di Evacuazione
val ScDrillBg = Color(0xFF241302)
val ScDrillSurface = Color(0xFF331B04)
val ScDrillAccent = Color(0xFFF59E0B)
val ScRealBg = Color(0xFF260505)
val ScRealSurface = Color(0xFF380909)
val ScRealAccent = Color(0xFFEF4444)

private val SmartCheckDarkScheme = darkColorScheme(
    primary = ScAccent,
    onPrimary = ScAccentFg,
    secondary = ScCyan,
    onSecondary = ScBgChassis,
    background = ScBgChassis,
    onBackground = ScTextPrimary,
    surface = ScSurface,
    onSurface = ScTextPrimary,
    surfaceVariant = ScSurface2,
    onSurfaceVariant = ScTextSub,
    outline = ScBorder,
    error = ScRed,
    onError = Color.White
)

@Composable
fun SmartCheckTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = SmartCheckDarkScheme,
        content = content
    )
}
