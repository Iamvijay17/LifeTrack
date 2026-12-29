package com.iamvijay.lifetrack.sendonce

import okhttp3.Interceptor
import okhttp3.RequestBody
import okhttp3.Response
import okio.BufferedSink

/**
 * Sends the body of a request to the server no more than once.
 *
 * When a connection that is being used again breaks, OkHttp repeats the request by itself, also when the server had already carried it out and only the answer
 * was lost: one tap on "+250 ml" became two drinks, and the app was told nothing. A body marked "one shot" is not repeated once sending has begun; the app
 * then hears that the connection was lost and decides itself (`addOnce` and the offline queue look first whether it arrived). Trying another address or a new
 * connection before anything was sent still happens, and so do repeats of requests without a body (reading).
 */
internal object SendOnceInterceptor : Interceptor {
  override fun intercept(chain: Interceptor.Chain): Response {
    val request = chain.request()
    val body = request.body
    if (body == null || body.isOneShot() || body.isDuplex()) return chain.proceed(request)
    return chain.proceed(request.newBuilder().method(request.method, OneShotBody(body)).build())
  }
}

private class OneShotBody(private val body: RequestBody) : RequestBody() {
  override fun contentType() = body.contentType()
  override fun contentLength() = body.contentLength()
  override fun writeTo(sink: BufferedSink) = body.writeTo(sink)
  override fun isOneShot() = true
}
