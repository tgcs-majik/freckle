import { ErrorRequestHandler } from 'express'
import { isNaN, isObject, isString } from 'lodash-es'

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- Express knows an error handler by its four parameters
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (
    isObject(err) &&
    'status' in err &&
    typeof err.status === 'number' &&
    !isNaN(err.status)
  ) {
    res.status(err?.status)
  } else {
    res.status(500)
  }

  res.setHeader('Content-Type', 'application/json')

  if (req.app.get('env') === 'development') {
    res.send(JSON.stringify(err, undefined, 2))
  } else if (isObject(err) && 'message' in err && isString(err.message)) {
    res.send(JSON.stringify({ message: err.message }))
  } else {
    res.send(JSON.stringify({ message: 'Internal Server Error' }))
  }
}
