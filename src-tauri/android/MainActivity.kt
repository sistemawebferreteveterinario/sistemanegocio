package com.techworldstudio.sistemapos

import android.graphics.Color
import android.os.Bundle
import android.view.View
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

// Pantalla principal de la app Android (reemplaza la de la plantilla de Tauri al compilar).
// Deja el espacio de la barra de estado (hora, batería), de los botones de Android y del
// teclado, para que nada del sistema quede encima de la app.
class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    val ink = Color.parseColor("#171717")
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(ink),
      navigationBarStyle = SystemBarStyle.dark(ink)
    )
    super.onCreate(savedInstanceState)
    val root = findViewById<View>(android.R.id.content)
    root.setBackgroundColor(ink)
    ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
      WindowInsetsCompat.CONSUMED
    }
  }
}
