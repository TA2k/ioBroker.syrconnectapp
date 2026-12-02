// xml-js supports the option nativeTypeAttributes (convert attribute values to numbers and booleans), but its type
// definitions do not declare it. This adds it, so that the type check accepts the options of main.js.
export {};

declare module 'xml-js' {
    namespace Options {
        interface XML2JS {
            nativeTypeAttributes?: boolean;
        }
    }
}
