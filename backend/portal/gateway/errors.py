from django.http import JsonResponse


class Failure(Exception):
    def __init__(self, status, code, param=None, retry=None, message=None):
        self.status = status
        self.code = code
        self.retry = retry
        kind = {
            401: "authentication_error",
            403: "permission_error",
            429: "rate_limit_error",
        }.get(status, "server_error" if status >= 500 else "invalid_request_error")
        self.body = {
            "error": {
                "type": kind,
                "code": code,
                "param": param,
                "message": message or code.replace("_", " ").capitalize(),
            }
        }
        super().__init__(code)

    def response(self):
        response = JsonResponse(self.body, status=self.status)
        if self.retry:
            response["Retry-After"] = str(self.retry)
        if self.status == 401:
            response["WWW-Authenticate"] = "Bearer"
        return response
