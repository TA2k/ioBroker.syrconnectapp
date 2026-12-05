'use strict';

/**
 * Errors raised by the SYR Connect clients.
 *
 * The caller tells them apart by their class: wrong credentials need new ones, a connection error is temporary and
 * the next update tries again.
 */

/** Base class of all errors raised by the SYR Connect clients. */
class SyrConnectError extends Error {
    /**
     * @param {string} message - Error message
     * @param {{ cause?: unknown }} [options] - The error that caused this one
     */
    constructor(message, options) {
        super(message, options);
        this.name = this.constructor.name;
    }
}

/**
 * The credentials were rejected.
 *
 * Raised by the cloud client for a wrong password and by the local client for HTTP 401/403 or an ADM request the
 * device does not accept.
 */
class SyrConnectAuthError extends SyrConnectError {}

/** The cloud or the device could not be reached or gave no usable answer. Temporary: the caller can retry later. */
class SyrConnectConnectionError extends SyrConnectError {}

/**
 * The cloud rejected the login for another cause than a wrong password.
 *
 * The cloud gives the same generic message for an unknown username and during outages, so this must not be taken as
 * wrong credentials while the adapter runs: the next update logs in again.
 */
class SyrConnectLoginFailedError extends SyrConnectConnectionError {}

/**
 * The cloud rejected the session token (invalid or expired).
 *
 * The cloud answers with HTTP 200 and <msg mtid="1">; the client then logs in again and repeats the request once.
 */
class SyrConnectSessionExpiredError extends SyrConnectConnectionError {}

/** The cloud or the local API answered with an HTTP error status; a redirect counts as error as well. */
class SyrConnectHttpError extends SyrConnectConnectionError {
    /**
     * @param {string} message - Error message
     * @param {number | undefined} status - HTTP status code
     * @param {{ cause?: unknown }} [options] - The error that caused this one
     */
    constructor(message, status, options) {
        super(message, options);
        this.status = status;
    }
}

/**
 * The cloud client does not know the device.
 *
 * The cloud addresses a device by its device collection (dclg), not by its serial number. The client takes the dclg
 * from the device lists it has fetched, so a device must be in one of them first.
 */
class SyrConnectDeviceNotFoundError extends SyrConnectError {}

/** An answer was received but cannot be used, e.g. JSON that is no object or an error code for a set command. */
class SyrConnectInvalidResponseError extends SyrConnectError {}

/**
 * Return whether an error means that no connection to the server could be opened.
 *
 * A network error is one the network of the caller may cause: the host name could not be resolved or the connection
 * was refused. Timeouts and every answer of the server are not network errors: the server can cause them as well.
 *
 * @param {unknown} err - Error raised by a client
 * @returns {boolean} True if the error or one of its causes is a network error
 */
function isNetworkError(err) {
    const networkCodes = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH'];
    /** @type {any} */
    let cause = err;
    while (cause) {
        if (networkCodes.includes(cause.code)) {
            return true;
        }
        cause = cause.cause;
    }
    return false;
}

module.exports = {
    SyrConnectError,
    SyrConnectAuthError,
    SyrConnectConnectionError,
    SyrConnectLoginFailedError,
    SyrConnectSessionExpiredError,
    SyrConnectHttpError,
    SyrConnectDeviceNotFoundError,
    SyrConnectInvalidResponseError,
    isNetworkError,
};
