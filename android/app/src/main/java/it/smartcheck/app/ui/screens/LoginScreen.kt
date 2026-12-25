package it.smartcheck.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import it.smartcheck.app.BuildConfig
import it.smartcheck.app.data.SmartCheckApi
import it.smartcheck.app.data.UserSession
import it.smartcheck.app.ui.theme.ScAccent
import it.smartcheck.app.ui.theme.ScAccentFg
import it.smartcheck.app.ui.theme.ScBgChassis
import it.smartcheck.app.ui.theme.ScBorder
import it.smartcheck.app.ui.theme.ScEmerald
import it.smartcheck.app.ui.theme.ScInset
import it.smartcheck.app.ui.theme.ScRed
import it.smartcheck.app.ui.theme.ScSurface
import it.smartcheck.app.ui.theme.ScTextSub
import kotlinx.coroutines.launch

@Composable
fun LoginScreen(
    api: SmartCheckApi,
    onLoggedIn: (UserSession) -> Unit
) {
    val scope = rememberCoroutineScope()
    var usernameInput by remember { mutableStateOf("") }
    var verifiedUser by remember { mutableStateOf<Pair<String, String>?>(null) }
    var passwordInput by remember { mutableStateOf("") }
    var showPassword by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    fun doVerify() {
        if (usernameInput.isBlank() || loading) return
        scope.launch {
            loading = true
            errorMsg = null
            runCatching { api.verifyUser(usernameInput) }
                .onSuccess { verifiedUser = it }
                .onFailure { errorMsg = it.message ?: "Utente non trovato" }
            loading = false
        }
    }

    fun doLogin() {
        val (uname, _) = verifiedUser ?: return
        if (passwordInput.isBlank() || loading) return
        scope.launch {
            loading = true
            errorMsg = null
            runCatching { api.login(uname, passwordInput) }
                .onSuccess { onLoggedIn(it) }
                .onFailure { errorMsg = it.message ?: "Credenziali errate" }
            loading = false
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(ScBgChassis)
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .imePadding()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 24.dp),
        contentAlignment = Alignment.Center
    ) {
        Card(
            colors = CardDefaults.cardColors(containerColor = ScSurface),
            border = BorderStroke(1.dp, ScBorder),
            shape = RoundedCornerShape(24.dp),
            modifier = Modifier
                .fillMaxWidth()
                .widthIn(max = 460.dp)
        ) {
            Column(
                modifier = Modifier.padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Surface(
                    color = ScInset,
                    shape = RoundedCornerShape(8.dp),
                    border = BorderStroke(1.dp, ScAccent.copy(alpha = 0.5f))
                ) {
                    Text(
                        text = "SMARTCHECK // FIELD OS NATIVE",
                        style = MaterialTheme.typography.labelSmall,
                        fontFamily = FontFamily.Monospace,
                        color = ScAccent,
                        fontWeight = FontWeight.ExtraBold,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                    )
                }

                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = "Accesso Terminale",
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.ExtraBold
                    )
                    Text(
                        text = "v${BuildConfig.VERSION_NAME} · Sincronizzato con Turso / Vercel",
                        style = MaterialTheme.typography.bodySmall,
                        fontFamily = FontFamily.Monospace,
                        color = ScTextSub
                    )
                }

                if (verifiedUser == null) {
                    OutlinedTextField(
                        value = usernameInput,
                        onValueChange = { usernameInput = it; errorMsg = null },
                        label = { Text("Username o Email") },
                        placeholder = { Text("cognome.nome") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                        keyboardActions = KeyboardActions(onNext = { doVerify() }),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Button(
                        onClick = { doVerify() },
                        enabled = !loading && usernameInput.isNotBlank(),
                        colors = ButtonDefaults.buttonColors(containerColor = ScAccent, contentColor = ScAccentFg),
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.fillMaxWidth().height(52.dp)
                    ) {
                        if (loading) {
                            CircularProgressIndicator(color = ScAccentFg, strokeWidth = 2.dp, modifier = Modifier.size(22.dp))
                        } else {
                            Text("VERIFICA IDENTITÀ", fontWeight = FontWeight.ExtraBold, fontFamily = FontFamily.Monospace)
                        }
                    }
                } else {
                    val (uname, fullName) = verifiedUser!!
                    Surface(
                        color = ScInset,
                        border = BorderStroke(1.dp, ScEmerald.copy(alpha = 0.55f)),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Text(
                                text = "UTENTE VERIFICATO",
                                style = MaterialTheme.typography.labelSmall,
                                color = ScEmerald,
                                fontFamily = FontFamily.Monospace,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = "$fullName (@$uname)",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }
                    OutlinedTextField(
                        value = passwordInput,
                        onValueChange = { passwordInput = it; errorMsg = null },
                        label = { Text("Password") },
                        visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                        trailingIcon = {
                            IconButton(onClick = { showPassword = !showPassword }) {
                                Icon(
                                    imageVector = if (showPassword) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                    contentDescription = "Mostra password"
                                )
                            }
                        },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { doLogin() }),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Button(
                        onClick = { doLogin() },
                        enabled = !loading && passwordInput.isNotBlank(),
                        colors = ButtonDefaults.buttonColors(containerColor = ScAccent, contentColor = ScAccentFg),
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.fillMaxWidth().height(52.dp)
                    ) {
                        if (loading) {
                            CircularProgressIndicator(color = ScAccentFg, strokeWidth = 2.dp, modifier = Modifier.size(22.dp))
                        } else {
                            Text("SBLOCCA SMARTCHECK", fontWeight = FontWeight.ExtraBold, fontFamily = FontFamily.Monospace)
                        }
                    }
                    TextButton(
                        onClick = { verifiedUser = null; passwordInput = ""; errorMsg = null },
                        modifier = Modifier.align(Alignment.Start)
                    ) {
                        Text("← Cambia utente", color = ScTextSub)
                    }
                }

                if (!errorMsg.isNullOrBlank()) {
                    Spacer(Modifier.height(2.dp))
                    Surface(
                        color = ScRed.copy(alpha = 0.14f),
                        border = BorderStroke(1.dp, ScRed.copy(alpha = 0.45f)),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = errorMsg!!,
                            color = ScRed,
                            style = MaterialTheme.typography.bodySmall,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(10.dp)
                        )
                    }
                }
            }
        }
    }
}
