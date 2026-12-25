package it.smartcheck.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val ScBgChassis = Color(0xFF08090C)
val ScBgSurface = Color(0xFF111318)
val ScBgInset = Color(0xFF0B0D11)
val ScAccent = Color(0xFFC8FF00)
val ScCyan = Color(0xFF00E5FF)
val ScAmber = Color(0xFFFF9F0A)
val ScRed = Color(0xFFFF3B30)
val ScEmerald = Color(0xFF10E988)
val ScTextPrimary = Color(0xFFF4F6FA)
val ScTextSecondary = Color(0xFF9AA3B2)

private val SmartCheckDarkColors = darkColorScheme(
    primary = ScAccent,
    onPrimary = ScBgChassis,
    secondary = ScCyan,
    onSecondary = ScBgChassis,
    background = ScBgChassis,
    onBackground = ScTextPrimary,
    surface = ScBgSurface,
    onSurface = ScTextPrimary,
    error = ScRed,
    onError = Color.White
)

@Composable
fun SmartCheckTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = SmartCheckDarkColors,
        content = content
    )
}
