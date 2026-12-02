//export mode an javascript object
module.exports = {
    // Identification & general info (no unit)
    getSRN: '', // Serial number (no unit)
    getVER: '', // Firmware version (no unit)
    getTYP: '', // Device type (no unit)
    getCNA: '', // Device name (no unit)
    getALM: '', // Alarm (no unit)
    getCDE: '', // Code / error code (no unit)

    // Resin capacities (assumed in grams – adjust if needed)
    getCS1: '%', // Remaining capacity of the resin in tank 1
    getCS2: '%', // Remaining capacity of the resin in tank 2
    getCS3: '%', // Remaining capacity of the resin in tank 3

    // Program information
    getCYN: '', // Current program number (no unit)
    getCYT: 'min', // Remaining time of the running regeneration program in minutes

    // Unknown/reserved
    getDEN: '', // (no unit)

    // Network and gateway
    getDGW: '', // Gateway (no unit)

    // Consumption & flow measurements
    getDWF: 'l/d', // Average daily water consumption in liters per day
    getFCO: 'mg/l', // Iron content in milligrams per liter
    getFIR: '', // Firmware name (no unit)
    getFLO: 'l/h', // Current flow in liters per hour
    getNPS: 's', // Time since the last turbine pulse in seconds
    getT2: 'min', // Maximum flow leakage time in minutes
    getTMP: 's', // Leakage protection deactivated for n seconds

    // Holiday dates (as calendar values)
    getHED: 'day', // Holiday start day
    getHEM: 'month', // Holiday start month
    getHEY: 'year', // Holiday start year
    getHSD: 'day', // Holiday end day
    getHSM: 'month', // Holiday end month
    getHSY: 'year', // Holiday end year

    // Network addresses
    getIPH: '', // IP address (no unit)

    // Water hardness
    getIWH: '°dH', // Water hardness in German degrees (°dH)
    getMAC: '', // MAC address (no unit)
    getMAN: '', // Manufacturer (no unit)
    getNOT: '', // Alert (no unit)
    getOWH: '°dH', // Soft water hardness in German degrees

    // Additional unknown parameters
    getPA1: '', // (no unit)
    getPA2: '', // (no unit)
    getPA3: '', // (no unit)

    // Pressure and regeneration details
    getPRS: 'bar', // Water pressure in bar
    getPST: '', // Pressure sensor installed (boolean, no unit)
    getRDO: 'g/l', // Salt dosage in grams per liter
    getRES: 'l', // Remaining capacity of water that can be treated, in liters
    getRG1: '', // Regeneration running 1 (boolean)
    getRG2: '', // Regeneration running 2 (boolean)
    getRG3: '', // Regeneration running 3 (boolean)
    getRPD: 'days', // Regeneration every x days (in days)
    getRPW: '', // Regeneration every xth day of week (no unit)
    getRTH: 'h', // Regeneration time (hour) in hours
    getRTI: 'hh:mm', // Total regeneration time in hours:minutes format
    getRTM: 'min', // Regeneration time (minute) in minutes

    // Miscellaneous
    getSCR: '', // Type (no unit)
    getSRE: '', // Service regenerations (count, no unit)

    // Salt supply and container amounts
    getSS1: 'weeks', // Salt in tank 1 lasts for n weeks
    getSS2: 'weeks', // Salt in tank 2 lasts for n weeks
    getSS3: 'weeks', // Salt in tank 3 lasts for n weeks
    getSTA: '', // Name of current program (no unit)
    getSV1: 'kg', // Amount of salt in container 1 (kilograms)
    getSV2: 'kg', // Amount of salt in container 2 (kilograms)
    getSV3: 'kg', // Amount of salt in container 3 (kilograms)
    getTOR: '', // Total regeneration priors (count, no unit)

    // Voltage measurements
    getVAC: 'V', // Voltage (Volts)
    getVS1: 'V', // Voltage sensor 1 (Volts)
    getVS2: 'V', // Voltage sensor 2 (Volts)
    getVS3: 'V', // Voltage sensor 3 (Volts)
    getWHU: '', // Unit of water hardness (no unit)

    // Commands (set-commands have no associated unit)
    setSIR: '', // Regenerate now (command, no unit)
    setSDR: '', // Regenerate later (command, no unit)
    setSMR: '', // Multi regenerate (command, no unit)

    // Consumption by day/week/month (assumed in liters)
    getMOF: 'l', // Consumption Monday (liters)
    getTUF: 'l', // Consumption Tuesday (liters)
    getWEF: 'l', // Consumption Wednesday (liters)
    getTHF: 'l', // Consumption Thursday (liters)
    getFRF: 'l', // Consumption Friday (liters)
    getSAF: 'l', // Consumption Saturday (liters)
    getSUF: 'l', // Consumption Sunday (liters)
    getTOF: 'l', // Consumption today (liters)
    getYEF: 'l', // Consumption yesterday (liters)
    getCWF: 'l', // Consumption current week (liters)
    getLWF: 'l', // Consumption last week (liters)
    getCMF: 'l', // Consumption current month (liters)
    getLMF: 'l', // Consumption last month (liters)
    getCOF: 'l', // Consumption complete (liters)
    getUWF: 'l', // Consumption untreated (liters)
    getTFO: 'l', // Consumption peak level (liters)
};
