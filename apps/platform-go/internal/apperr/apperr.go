package apperr

import (
	"errors"
	"fmt"
	"net/http"
)

// Error is the API-facing error shape: {"error":{"code","message","details"}}.
type Error struct {
	Status  int    `json:"-"`
	Code    string `json:"code"`
	Message string `json:"message"`
	Details any    `json:"details,omitempty"`
}

func (e *Error) Error() string { return e.Message }

func New(status int, code, message string, details ...any) *Error {
	e := &Error{Status: status, Code: code, Message: message}
	if len(details) > 0 {
		e.Details = details[0]
	}
	return e
}

func BadRequest(message, code string, details ...any) *Error {
	return New(http.StatusBadRequest, code, message, details...)
}

func Unauthorized(message, code string) *Error {
	if message == "" {
		message = "Unauthorized"
	}
	if code == "" {
		code = "UNAUTHORIZED"
	}
	return New(http.StatusUnauthorized, code, message)
}

func Forbidden(message, code string) *Error {
	return New(http.StatusForbidden, code, message)
}

func NotFound(message, code string) *Error {
	return New(http.StatusNotFound, code, message)
}

func Conflict(message, code string) *Error {
	return New(http.StatusConflict, code, message)
}

func TooManyRequests(message, code string) *Error {
	return New(http.StatusTooManyRequests, code, message)
}

func Validation(message string) *Error {
	return New(http.StatusUnprocessableEntity, "VALIDATION_ERROR", message)
}

func Internal(message string) *Error {
	return New(http.StatusInternalServerError, "INTERNAL_ERROR", message)
}

func As(err error) *Error {
	var appErr *Error
	if errors.As(err, &appErr) {
		return appErr
	}
	return nil
}

func RuleDenied(reason string) *Error {
	return New(http.StatusForbidden, "RULE_DENIED", fmt.Sprintf("Permission denied: %s", reason))
}
