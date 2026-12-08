// Stand-in for the module the webOS runtime provides. Records registrations
// and activities so the runtime check can drive `start` like the Luna bus.
'use strict';
function Service(id) {
    Service.instance = this;
    this.id = id;
    this.methods = {};
    this.activities = { created: 0, completed: 0 };
    const activities = this.activities;
    this.activityManager = {
        create(name, callback) {
            activities.created++;
            setImmediate(() => callback({ name }));
        },
        complete(_activity, callback) {
            activities.completed++;
            if (callback) callback();
        },
    };
}
Service.prototype.register = function (name, request, cancel) {
    this.methods[name] = { request, cancel };
};
module.exports = Service;
