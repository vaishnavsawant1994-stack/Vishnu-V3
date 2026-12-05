from starlette.middleware.base import BaseHTTPMiddleware


class ApiNoStoreMiddleware(BaseHTTPMiddleware):
    """Keep authenticated and owner API responses out of browser HTTP caches."""

    async def dispatch(self, request, call_next):
        response = await call_next(request)
        path = request.url.path
        if any(path == prefix or path.startswith(prefix + '/') for prefix in ('/api', '/iphone/api', '/web/api')):
            response.headers['Cache-Control'] = 'private, no-store'
            response.headers['Pragma'] = 'no-cache'
            response.headers['Expires'] = '0'
        return response
