package com.iamvijay.lifetrack.sendonce

import java.io.BufferedReader
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.Collections
import kotlin.concurrent.thread
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** Against a real socket: a server that carries a request out and drops the connection instead of answering. */
class SendOnceInterceptorTest {
  private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
  private val seen: MutableList<String> = Collections.synchronizedList(mutableListOf())

  init {
    thread(isDaemon = true) {
      try { while (true) server.accept().let { s -> thread(isDaemon = true) { serve(s) } } } catch (_: IOException) { }
    }
  }

  private fun serve(socket: Socket) = socket.use {
    val input = it.getInputStream().bufferedReader()
    while (true) {
      val body = read(input) ?: return
      seen += body
      if (body == "lose" && seen.count { b -> b == "lose" } == 1) return // carried out, never answered
      it.getOutputStream().apply { write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".toByteArray()); flush() }
    }
  }

  /** The body, or the path of a request without one. */
  private fun read(input: BufferedReader): String? {
    val path = (input.readLine() ?: return null).split(" ")[1].drop(1)
    var length = 0
    while (true) {
      val line = input.readLine() ?: return null
      if (line.isEmpty()) break
      if (line.startsWith("Content-Length:", ignoreCase = true)) length = line.substringAfter(":").trim().toInt()
    }
    return if (length == 0) path else String(CharArray(length) { input.read().toChar() })
  }

  private fun request(path: String = "") = Request.Builder().url("http://127.0.0.1:${server.localPort}/$path")
  private fun OkHttpClient.post(body: String) = newCall(request().post(body.toRequestBody()).build()).execute().use { it.body!!.string() }
  private fun OkHttpClient.get(path: String) = newCall(request(path).build()).execute().use { it.body!!.string() }

  private val plain = OkHttpClient()
  private val once = OkHttpClient.Builder().addInterceptor(SendOnceInterceptor).build()

  @After fun close() = server.close()

  @Test fun `without it, a lost answer on a used connection sends the save twice`() {
    plain.post("first")
    assertEquals("ok", plain.post("lose"))
    assertEquals(listOf("first", "lose", "lose"), seen)
  }

  @Test fun `with it, the save goes out once and the app hears of the lost connection`() {
    once.post("first")
    assertThrows(IOException::class.java) { once.post("lose") }
    assertEquals(listOf("first", "lose"), seen)
  }

  @Test fun `the next save works on a new connection`() {
    once.post("first")
    assertThrows(IOException::class.java) { once.post("lose") }
    assertEquals("ok", once.post("next"))
    assertEquals(listOf("first", "lose", "next"), seen)
  }

  @Test fun `reading is still repeated`() {
    once.post("first")
    assertEquals("ok", once.get("lose"))
    assertEquals(listOf("first", "lose", "lose"), seen)
  }
}
